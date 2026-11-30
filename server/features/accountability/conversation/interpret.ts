import type { StudentContext } from '../../../../shared/types';
import { buildMorningBriefing } from '../services';
import { addDays,localTimestamp,resolveCourse,resolveDate } from './actions';
import { addMinutesToLocal,durationMinutesBetween,extractAllTimeRanges,extractCommitmentOrAvailability,extractSingleTime,extractTimeRange,findDateToken,findMatchingCommitments,findMentionedCourse,formatClockRange,normalizeSpeechTimes,normalizeTypos,parseConfidenceChange,parseMinutesMention,splitModificationClauses,wantsDayPostponed } from './entities';
import { SessionState } from './state';
export function routeLocally(ctx: StudentContext, raw: string, session: SessionState):
  | { name: string; args: Record<string, unknown> }
  | { conversational: string }
  | { startCheckIn: true }
  | { directCheckIn: { title: string; args: Record<string, unknown> } }
  | { customAction: { tool: 'remove_commitment' | 'edit_commitment'; title: string; args: Record<string, unknown> } }
  | null {
  const text = normalizeTypos(raw.trim());
  const lower = text.toLowerCase();

  // ---- ACTION-FIRST: Explicit negation, cancellation, deletion & editing BEFORE any creation rules ----

  // A1. "Don't move my calculus session" / protect existing study session
  if (/\b(don't|do not|dont)\s+(move|change|touch|reschedule)\b/i.test(lower)) {
    return { conversational: 'Understood — I will leave your existing study session where it is and make no changes.' };
  }

  // A2. "Don't schedule anything for tomorrow" -> protect tomorrow as a rest/no-study day
  if (/\b(don't|do not|dont)\s+schedule\s+(?:anything|any\s+(?:study|sessions?|work|tasks?))\b/i.test(lower)) {
    const dateToken = findDateToken(text) ?? 'today';
    const targetDate = resolveDate(ctx, dateToken);
    const weekday = (() => { const d = new Date(`${targetDate}T12:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; })();
    const avail = ctx.availability.filter(a => a.weekday === weekday).sort((a, b) => a.startTime.localeCompare(b.startTime));
    return { name: 'add_commitment', args: { title: 'Personal break', date: dateToken, startTime: avail[0]?.startTime ?? '14:00', endTime: avail.at(-1)?.endTime ?? '20:00', postponeDay: true } };
  }

  // A3. Cancel / delete / remove commitment OR "Actually, I'm not going out anymore" / "I'm free tomorrow after all" / "Cancel that" / "I changed my mind" / "Put my study sessions back"
  const isCancelIntent =
    /\b(cancel|delete|remove|drop|undo|never ?mind|changed my mind|not going|no longer|free .* after all|i'?m free|put my study sessions back|restore my study)\b/i.test(lower)
    && !/\b(add|schedule|have a)\b/i.test(lower);
  if (isCancelIntent) {
    if (session.hasPendingConfirm && /^(?:actually,?\s*)?(cancel(?: that)?|never ?mind|i changed my mind)\.?$/i.test(lower)) {
      session.hasPendingConfirm = false;
      session.personalTime = undefined;
      return { conversational: 'Okay, cancelled — no changes were made.' };
    }
    const matches = findMatchingCommitments(ctx, text, session);
    if (matches.length === 1) {
      const target = matches[0];
      return {
        customAction: {
          tool: 'remove_commitment',
          title: `Cancel ${target.title}`,
          args: { commitmentId: target.id }
        }
      };
    }
    if (matches.length > 1) {
      const list = matches.map(c => `"${c.title}" (${c.start.slice(0, 10)} ${c.start.slice(11, 16)}–${c.end.slice(11, 16)})`).join(', ');
      return { conversational: `Which commitment would you like to cancel? I found: ${list}.` };
    }
    if (/\b(free|put my study sessions back|restore my study)\b/i.test(lower)) {
      return { name: 'replan_schedule', args: { reason: `Student is free again (${text}); restore study allocations.` } };
    }
    return { conversational: `I couldn't find a matching commitment to cancel.${ctx.commitments.length ? ` Your current commitments are: ${ctx.commitments.map(c => `${c.title} (${c.start.slice(0, 10)})`).join(', ')}.` : ''}` };
  }

  // A4. Move / resize / extend / rename an existing commitment
  const normLower = normalizeSpeechTimes(lower);
  const isRenameCommitment = /\brename\b.*\bto\b/i.test(lower);
  const relResizeMatch = normLower.match(/\b(?:got\s+)?(extended|lengthened|shortened|cut)\s+by\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?)\b/i)
    ?? normLower.match(/\b(extend|lengthen|shorten)\b.*\bby\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?)\b/i);
  const isAbsResizeCommitment = !relResizeMatch && /\bmake (?:it|that|my \w+)\b.*\b(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?)\b/i.test(normLower);
  const isMoveCommitment = !/\b(all|reviews?|tasks?|sessions?|studying)\b/i.test(lower) && (
    /\b(move|moved|reschedule|rescheduled|changed to|pushed(?: back)? to|shifted to|is now|instead)\b/i.test(lower)
  );

  if (isMoveCommitment || Boolean(relResizeMatch) || isAbsResizeCommitment || isRenameCommitment) {
    const split = isMoveCommitment ? splitModificationClauses(text) : null;
    const lookupText = relResizeMatch
      ? text.slice(0, text.toLowerCase().indexOf(relResizeMatch[1].toLowerCase())).trim() || text
      : split
        ? split.source
        : text.replace(/\bto\s+(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2})\b/i, '');
    const matches = findMatchingCommitments(ctx, lookupText, session);
    if (matches.length === 1) {
      const target = matches[0];
      const tz = ctx.profile.timezone || 'America/Toronto';
      const origDurMin = Math.max(15, durationMinutesBetween(target.start, target.end));
      const origStartClock = target.start.slice(11, 16);
      const beforeLabel = `${formatClockRange(target.start, target.end)} (${origDurMin} min)`;

      if (isRenameCommitment) {
        const newTitle = text.match(/\bto\s+(.+)$/i)?.[1]?.replace(/[.!?]+$/, '').trim();
        if (newTitle) {
          if (newTitle === target.title) {
            return { conversational: `"${target.title}" already has that name — no changes needed.` };
          }
          return { customAction: { tool: 'edit_commitment', title: `Rename ${target.title}`, args: { commitmentId: target.id, title: newTitle, start: target.start, end: target.end, description: `Rename "${target.title}" to "${newTitle}"` } } };
        }
      }

      if (relResizeMatch) {
        const verb = relResizeMatch[1].toLowerCase();
        const amount = Number(relResizeMatch[2]);
        const unit = relResizeMatch[3].toLowerCase();
        const deltaMin = (unit.startsWith('h') ? Math.round(amount * 60) : Math.round(amount)) * (/short|cut/.test(verb) ? -1 : 1);
        const newDurMin = Math.max(15, origDurMin + deltaMin);
        const newEnd = addMinutesToLocal(target.start, newDurMin, tz);
        if (newEnd === target.end) {
          return { conversational: `"${target.title}" is already ${beforeLabel} — no changes needed.` };
        }
        const afterLabel = `${formatClockRange(target.start, newEnd)} (${newDurMin} min)`;
        return {
          customAction: {
            tool: 'edit_commitment',
            title: `Update ${target.title}`,
            args: {
              commitmentId: target.id,
              title: target.title,
              start: target.start,
              end: newEnd,
              description: `Update "${target.title}" from ${beforeLabel} to ${afterLabel}`
            }
          }
        };
      }

      if (isAbsResizeCommitment) {
        const mins = parseMinutesMention(normalizeSpeechTimes(text));
        if (mins && mins >= 15) {
          const newEnd = addMinutesToLocal(target.start, mins, tz);
          if (newEnd === target.end) {
            return { conversational: `"${target.title}" is already ${beforeLabel} — no changes needed.` };
          }
          const afterLabel = `${formatClockRange(target.start, newEnd)} (${mins} min)`;
          return {
            customAction: {
              tool: 'edit_commitment',
              title: `Update ${target.title}`,
              args: {
                commitmentId: target.id,
                title: target.title,
                start: target.start,
                end: newEnd,
                description: `Update "${target.title}" from ${beforeLabel} to ${afterLabel}`
              }
            }
          };
        }
      }

      if (isMoveCommitment && split) {
        const destDateToken = findDateToken(split.dest);
        const destRanges = extractAllTimeRanges(split.dest);
        const destRange = destRanges.at(-1) ?? null;
        const destSingle = !destRange ? extractSingleTime(split.dest) : null;

        if (destDateToken || destRange || destSingle) {
          const newDate = destDateToken ? resolveDate(ctx, destDateToken) : target.start.slice(0, 10);
          const newStartClock = destRange?.startTime ?? destSingle ?? origStartClock;
          const newStart = localTimestamp(newDate, newStartClock, tz);
          let newEnd: string;
          if (destRange) {
            const endDate = destRange.endNextDay ? addDays(newDate, 1) : newDate;
            newEnd = localTimestamp(endDate, destRange.endTime, tz);
          } else {
            newEnd = addMinutesToLocal(newStart, origDurMin, tz);
          }
          if (newStart === target.start && newEnd === target.end) {
            return { conversational: `"${target.title}" is already scheduled for ${beforeLabel} — no changes needed.` };
          }
          const newDurMin = durationMinutesBetween(newStart, newEnd);
          const afterLabel = `${formatClockRange(newStart, newEnd)} (${newDurMin} min)`;
          return {
            customAction: {
              tool: 'edit_commitment',
              title: `Move ${target.title}`,
              args: {
                commitmentId: target.id,
                title: target.title,
                start: newStart,
                end: newEnd,
                description: `Move "${target.title}" from ${beforeLabel} to ${afterLabel}`
              }
            }
          };
        }
      }
    }
  }

  // 0a. Caught up / ahead / finished early ("I'm already caught up with calculus", "I finished my assignment early")
  // Never fabricate completed study sessions/minutes or alter confidence unless explicitly stated.
  if (/\b(caught up|all caught up|ahead in|ahead with|on top of|finished (?:my |the )?(?:assignment|homework|lab|paper|project|work)?\s*early)\b/i.test(lower)) {
    const courseQuery = findMentionedCourse(ctx, text);
    if (!courseQuery) {
      if (/\bfinished\b.*\bearly\b/i.test(lower)) {
        return { name: 'replan_schedule', args: { reason: 'Student finished academic work early; reduce unnecessary upcoming study allocations.' } };
      }
      return { conversational: `Nice! Which course are you caught up in? Your courses are ${ctx.courses.map(c => c.name).join(', ')}.` };
    }
    const course = resolveCourse(ctx, courseQuery);
    const explicitConf = parseConfidenceChange(text, course.confidence);
    if (explicitConf !== undefined) {
      return {
        directCheckIn: {
          title: `Update ${course.name} status`,
          args: {
            date: ctx.today,
            confidence: { [course.id]: explicitConf },
            note: `Student is caught up in ${course.name}; reduce/reallocate upcoming study allocations without logging unverified study minutes.`,
            reports: []
          }
        }
      };
    }
    return { name: 'replan_schedule', args: { reason: `Student is caught up in ${course.name}; reduce or reallocate upcoming study allocations.`,intent:{excludeCourseDates:[{courseId:course.id,date:ctx.today}]} } };
  }

  // 0b. Finished everything today ("I finished everything I needed to do today")
  // Distinguish workload completion from actual time spent studying: ask before logging study minutes.
  if (/\b(finished everything|done (?:with )?everything|completed everything|did everything)\b.*\b(today|needed)\b/i.test(lower)) {
    const plannedToday = ctx.sessions.filter(s => s.date === ctx.today && s.status === 'planned');
    if (!plannedToday.length) {
      return { conversational: `All of your planned sessions for ${ctx.today} are already logged. Nice work!` };
    }
    session.awaitingFinishMinutes = true;
    const total = plannedToday.reduce((n, s) => n + s.durationMinutes, 0);
    return {
      conversational: `Great job finishing your work for today! You had ${plannedToday.length} sessions planned (${total} min total). Did you spend the full planned time on each, or roughly how many minutes per session (or say "just replan" to update your schedule without logging minutes)?`
    };
  }

  // 0c. Falling behind / struggling in a subject ("I'm falling behind in chemistry / physics", "I'm falling behind")
  if (/\b(falling behind|behind in|behind on|struggling (?:in|with)|having trouble (?:in|with)|need more time)\b/i.test(lower)) {
    const courseQuery = findMentionedCourse(ctx, text);
    if (!courseQuery) {
      session.awaitingBehindCourse = true;
      return { conversational: `I can boost priority and adjust your schedule for that course. Which of your courses do you mean? (${ctx.courses.map(c => `${c.name} [${c.code}]`).join(', ')})` };
    }
    const course = resolveCourse(ctx, courseQuery);
    const nextConf = Math.max(1, course.confidence - 1);
    return {
      directCheckIn: {
        title: `Boost ${course.name} priority`,
        args: {
          date: ctx.today,
          confidence: { [course.id]: nextConf },
          note: `Student is falling behind in ${course.name}; increase academic priority and allocate more study time.`,
          reports: []
        }
      }
    };
  }

  // 0d. Taking an intentional break ("I just want a break today", "I want to take tomorrow off")
  // Never treat an intentional break as failed study adherence (missed): protect it as a personal commitment + redistribute that day.
  if (/\b(want a break|need a break|take a break|taking a break|day off|rest day|take (?:today|tomorrow|\w+day) off)\b/i.test(lower)) {
    const dateToken = findDateToken(text) ?? 'today';
    const targetDate = resolveDate(ctx, dateToken);
    const weekday = (() => { const d = new Date(`${targetDate}T12:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; })();
    const avail = ctx.availability.filter(a => a.weekday === weekday).sort((a, b) => a.startTime.localeCompare(b.startTime));
    const startTime = avail[0]?.startTime ?? '14:00';
    const endTime = avail.at(-1)?.endTime ?? '20:00';
    return { name: 'add_commitment', args: { title: 'Personal break', date: dateToken, startTime, endTime, postponeDay: true } };
  }

  // 0e. Protecting personal time ("I want to go out with my friends tonight", "I wanna party tomorrow push back all my tasks", "I have a hangout tomorrow 4:00 p.m. to 6:00 p.m.", "I'm busy tomorrow")
  if (/\b(go out|hang ?out|see friends|with (?:my )?friends|party|celebrate|date night|movie night|personal time|take tonight off|busy (?:today|tonight|tomorrow))\b/i.test(lower)) {
    const tr = extractTimeRange(text);
    const date = findDateToken(text) ?? 'today';
    const postponeDay = wantsDayPostponed(text);
    const title = /hang ?out/i.test(lower) ? 'Hangout' : /party|celebrate/i.test(lower) ? 'Party' : /friends/i.test(lower) ? 'Time with friends' : /busy/i.test(lower) ? 'Personal commitment' : 'Personal time';
    if (tr) {
      return { name: 'add_commitment', args: { title, date, startTime: tr.startTime, endTime: tr.endTime, ...(postponeDay ? { postponeDay: true } : {}) } };
    }
    session.personalTime = { title, date, postponeDay, reasonHint: text };
    return { conversational: `Sounds good — what time would you like me to protect for "${title}" ${date === 'today' ? 'today' : date} (for example, "6 PM to 10 PM" or "all day") so I can ${postponeDay ? 'protect that time and move your tasks off that day' : 'reorganize your study sessions around it'}?` };
  }

  // 0. Evening check-in trigger
  if (/\b(done studying|finished studying|evening check-?in|check in for today|check in with my day|wrap up (?:my )?(?:day|studying)|done for today)\b/i.test(lower)) {
    return { startCheckIn: true };
  }

  // 1. Morning briefing / priority coaching
  if (/\b(morning briefing|daily briefing|briefing|what should i study|what to study|what should i (?:focus on|prioritize)|which (?:course|class|subject) (?:should i|needs)|am i behind|unfinished work)\b/i.test(lower)) {
    return { name: 'get_daily_briefing', args: {} };
  }

  // 2. Approve schedule change
  if (/\b(approve|accept|apply|confirm)\b.*\b(schedule|change|proposal|plan)\b|\bapprove it\b/i.test(lower)) {
    return { name: 'approve_schedule_change', args: {} };
  }

  // 3. Record grade
  const gradeMatch = text.match(/\b(?:got|scored|received|earned|grade(?:d)?(?:\s+(?:of|is|was))?|mark(?:\s+of)?)\s+(?:a\s+)?(\d{1,3}(?:\.\d+)?)\s*(?:%|percent)?/i)
    || text.match(/\b(\d{1,3}(?:\.\d+)?)\s*(?:%|percent)\s+(?:on|in|for)\b/i);
  if (gradeMatch && /\b(midterm|quiz|final|exam|assignment|test|lab|paper|project|grade|percent|%)\b/i.test(lower) && !/\b(goal|target|aim|want to get)\b/i.test(lower)) {
    const course = findMentionedCourse(ctx, text);
    const assessMatch = text.match(/\b(quiz\s*\d*|midterm|final(?:\s+exam)?|exam\s*\d*|assignment\s*\d*|lab\s*\d*)\b/i);
    if (course && assessMatch) {
      return { name: 'record_grade', args: { course, assessment: assessMatch[1], gradePercent: Number(gradeMatch[1]) } };
    }
  }

  // 4. Update academic goal
  if (/\b(goal|target|aim|weekly study|study goal|raise my .* goal|hours a week)\b/i.test(lower)) {
    const course = findMentionedCourse(ctx, text);
    if (course) {
      const targetMatch = text.match(/\b(\d{1,3})\s*(?:%|percent)\b/i) || text.match(/\b(?:target|goal|to)\s+(\d{1,3})\b/i);
      const hoursMatch = text.match(/\b(\d+(?:\.\d+)?)\s*hours?\b/i);
      const minsMatch = text.match(/\b(\d+)\s*(?:minutes?|mins?)\b/i);
      const args: Record<string, unknown> = { course };
      if (targetMatch) args.targetGrade = Number(targetMatch[1]);
      if (hoursMatch) args.weeklyMinutes = Math.round(Number(hoursMatch[1]) * 60);
      else if (minsMatch) args.weeklyMinutes = Number(minsMatch[1]);
      if (args.targetGrade !== undefined || args.weeklyMinutes !== undefined) return { name: 'update_goal', args };
    }
  }

  // 5. Commitment or availability
  const extra = extractCommitmentOrAvailability(ctx, text);
  if (extra) return { name: extra.tool, args: extra.args };

  // 6. Study adherence
  if (/\b(skipped|missed|didn't study|did not study|finished|completed|studied|did \d+ min|only managed)\b/i.test(lower)) {
    const course = findMentionedCourse(ctx, text);
    if (course) {
      const status = /\b(skipped|missed|didn't|did not)\b/i.test(lower) ? 'missed' : 'completed';
      const mins = parseMinutesMention(text);
      const c = resolveCourse(ctx, course);
      const conf = parseConfidenceChange(text, c.confidence);
      const date = findDateToken(text);
      return {
        name: 'log_study',
        args: {
          course, status,
          ...(mins !== undefined && status === 'completed' ? { actualMinutes: mins } : {}),
          ...(conf !== undefined ? { confidence: conf } : {}),
          ...(date ? { date } : {})
        }
      };
    }
  }

  // 7. Re-plan schedule
  if (/\b(re-?plan|reschedule|rebalance|adjust my (?:study )?(?:plan|schedule))\b/i.test(lower)) {
    return { name: 'replan_schedule', args: { reason: text } };
  }

  // 8. Schedule lookup
  if (/\b(schedule|calendar|sessions?|commitments?|what do i have|what's on|whats on)\b/i.test(lower)) {
    const date = findDateToken(text);
    if (date && !/\bweek\b/i.test(lower)) return { name: 'get_schedule', args: { start: date, end: date } };
    return { name: 'get_schedule', args: { start: date ?? 'today' } };
  }

  // 9. Progress
  if (/\b(progress|how many minutes|how much have i studied|average grade|study stats)\b/i.test(lower)) {
    return { name: 'get_progress', args: {} };
  }

  // 10. Academic overview
  if (/\b(overview|summary|courses?|deadlines?|grades?|how am i doing|upcoming|status|planner)\b/i.test(lower)) {
    return { name: 'planner_overview', args: {} };
  }

  // 11. General greetings & conversational coaching
  if (/^(hi|hello|hey|good morning|good afternoon|good evening|thanks|thank you|help)\b/i.test(lower)) {
    if (/good morning/i.test(lower)) return { name: 'get_daily_briefing', args: {} };
    if (/good evening/i.test(lower)) return { startCheckIn: true };
    if (/thanks|thank you/i.test(lower)) return { conversational: "You're welcome! Let me know whenever you want a morning briefing, evening check-in, or schedule update." };
    const b = buildMorningBriefing(ctx, ctx.today);
    return {
      conversational: `Hi ${ctx.profile.name.split(' ')[0]}! Today (${ctx.today}) you have ${b.briefing.plannedMinutes} minutes planned. Ask for your "morning briefing", say "I'm done studying for today" for an evening check-in, or tell me a grade, commitment, or availability change.`
    };
  }

  return null;
}


