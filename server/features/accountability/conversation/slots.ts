import nlp from 'compromise';
import type { StudentContext } from '../../../../shared/types';
import { capabilities } from './capabilities';
import { commitmentTitle, extractTimeRange, extractSingleTime, findDateToken, findMentionedCourse, parseMinutesMention } from './entities';
import { addDays, editAvailability, localTimestamp, parseDays, resolveCourse, resolveDate } from './resolution';
import { recordMatches, type Meaning } from './language';
import type { SessionState } from './state';
export function fillSlots(task: NonNullable<SessionState['task']>, text: string, ctx: StudentContext, meaning: Meaning, session: SessionState) {
    const a = task.args, waiting = task.waiting, kind = task.kind;
    const normalized = nlp(text);
    normalized.numbers().toNumber();
    const normalizedText = normalized.text();
    const quotes = [...text.matchAll(/["“]([^"”]+)["”]/g)].map(m => m[1]);
    const quoted = /\brename\b/i.test(text) ? quotes.at(-1) : quotes[0];
    const ownership = /\b(?:move|transfer|reassign)\b/i.test(text) && kind === 'document' ? text.split(/\bto\b/i).at(-1) : text.match(/\bfor\s+(?:my\s+)?(.+?)(?:\s+(?:due|worth|from|on|with)\b|$)/i)?.[1];
    const courseQuery = findMentionedCourse(ctx, ownership || text);
    let course = courseQuery ? (() => { try {
        return resolveCourse(ctx, courseQuery);
    }
    catch {
        return undefined;
    } })() : undefined;
    if (!course) {
        const matches = recordMatches(text, ctx.courses, c => [c.name, c.code]);
        if (matches.length === 1)
            course = matches[0];
    }
    if (!course && /\b(?:it|that|this course)\b/i.test(text))
        course = ctx.courses.find(c => c.id === session.lastCourseId);
    if (course) {
        session.lastCourseId = course.id;
        if (['assessment', 'document'].includes(kind || '') && (!a.id || waiting === 'courseId' || kind === 'document' && /\b(?:move|transfer|reassign)\b/i.test(text)))
            a.courseId = course.id;
    }
    if (a.courseId && ['assessment', 'document'].includes(kind || ''))
        session.lastCourseId = String(a.courseId);
    const numeric = Number(normalizedText.match(/-?\d+(?:\.\d+)?\b/)?.[0]);
    const percent = text.match(/(-?\d+(?:\.\d+)?)\s*(?:%|percent)/i);
    const range = extractTimeRange(text), clock = extractSingleTime(text);
    const date = meaning.dates[0] || (findDateToken(text) ? resolveDate(ctx, findDateToken(text)) : undefined);
    const plain = text.trim().replace(/[.!?]+$/, '');
    if (waiting && ['name', 'code', 'title', 'label', 'color', 'filename', 'note'].includes(waiting))
        a[waiting] = quoted || plain;
    if (waiting && ['difficulty', 'confidence', 'targetGrade', 'currentGrade', 'weightPercent', 'gradePercent'].includes(waiting) && Number.isFinite(numeric))
        a[waiting] = numeric;
    if (kind === 'course') {
        const code = text.match(/\b[A-Z]{2,8}\s?\d{2,4}[A-Z]?\b/)?.[0];
        if (code)
            a.code = code;
        const codeEdit = /\b(?:course code|code to|code is)\b/i.test(text);
        if (codeEdit && quoted)
            a.code = quoted;
        const name = !codeEdit && (quoted || text.match(/\brename\b.+?\bto\s+(.+)$/i)?.[1] || text.match(/(?:course|class)\s+(?:called|named)\s+(.+?)(?:\s+(?:with|code|target)|$)/i)?.[1]);
        if (name)
            a.name = name;
        const color = text.match(/#[\da-f]{6}\b/i)?.[0];
        if (color)
            a.color = color;
        for (const key of ['difficulty', 'confidence', 'targetGrade', 'currentGrade'] as const) {
            const label = { difficulty: 'difficulty', confidence: 'confidence', targetGrade: 'target', currentGrade: 'current grade' }[key];
            const m = normalizedText.match(new RegExp(`${label}(?: is| of| to| at)?\\s+(\\d+(?:\\.\\d+)?)`, 'i'));
            if (m)
                a[key] = Number(m[1]);
        }
    }
    if (kind === 'assessment') {
        if (quoted)
            a.title = quoted;
        else {
            const title = text.match(/\b((?:assignment|quiz|midterm|final exam|exam|essay|lab|project)(?:\s+\d+)?)\b/i)?.[0];
            if (title && !a.id)
                a.title = title;
        }
        if (date)
            a.dueDate = date;
        if (range && a.dueDate) {
            a.start = localTimestamp(String(a.dueDate), range.startTime, ctx.profile.timezone);
            a.end = localTimestamp(String(a.dueDate), range.endTime, ctx.profile.timezone);
        }
        else if (date && a.start && a.end) {
            a.start = localTimestamp(date, String(a.start).slice(11, 16), ctx.profile.timezone);
            a.end = localTimestamp(date, String(a.end).slice(11, 16), ctx.profile.timezone);
        }
        if (percent)
            a.weightPercent = Number(percent[1]);
    }
    if (kind === 'semester' || kind === 'editSemester') {
        if (quoted)
            a.label = quoted;
        else {
            const label = text.match(/\b(?:Fall|Winter|Spring|Summer)\s+20\d\d\b/i)?.[0];
            if (label)
                a.label = label;
        }
        if (waiting === 'start' && date)
            a.start = date;
        else if (waiting === 'end' && date)
            a.end = date;
        else if (meaning.dates.length >= 2) {
            a.start = meaning.dates[0];
            a.end = meaning.dates[1];
        }
    }
    if (kind === 'selectSemester') {
        // Semesters are resolved asynchronously by the dialogue caller.
    }
    if (kind === 'profile') {
        const patch = (a.patch ||= {}) as Record<string, unknown>;
        const name = text.match(/\b(?:call me|my name is|name to|go by|be called)\s+(.+?)(?:[.!?]|$)/i)?.[1]?.replace(/,?\s+please$/i, '');
        if (name)
            patch.name = name;
        const minutes = parseMinutesMention(normalizedText);
        if (minutes !== undefined)
            patch.preferredSessionMinutes = minutes;
        const preference = text.match(/\b(morning|afternoon|evening)\b/i)?.[1];
        if (preference)
            patch.studyPreference = preference.toLowerCase();
        if (waiting === 'preference' && Number.isFinite(numeric))
            patch.preferredSessionMinutes = numeric;
    }
    if (kind === 'document' && quoted)
        a.title = quoted;
    if (kind === 'grade') {
        const previous = ctx.assessments.find(r => r.id === a.assessmentId);
        if (course && previous && previous.courseId !== course.id) {
            const candidates = ctx.assessments.filter(r => r.courseId === course.id && r.title.toLowerCase() === previous.title.toLowerCase());
            if (candidates.length === 1)
                a.assessmentId = candidates[0].id;
            else
                delete a.assessmentId;
        }
        if (percent)
            a.gradePercent = Number(percent[1]);
        else {
            const m = text.match(/(?:got|scored|mark was|score was|grade is|came back at)\s+(\d+(?:\.\d+)?)/i);
            if (m)
                a.gradePercent = Number(m[1]);
        }
    }
    if (kind === 'grade' && !a.assessmentId) {
        const pool = ctx.assessments.filter(r => !course || r.courseId === course.id);
        const matches = recordMatches(text, pool, r => [r.title]);
        if (matches.length === 1)
            a.assessmentId = matches[0].id;
        else if (waiting === 'assessmentId' && pool.length === 1)
            a.assessmentId = pool[0].id;
    }
    if (kind === 'goal') {
        const goal = ctx.goals.find(g => g.courseId === (course?.id || session.lastCourseId));
        if (goal)
            a.goalId = goal.id;
        if (percent)
            a.targetGrade = Number(percent[1]);
        const minutes = parseMinutesMention(normalizedText);
        if (minutes !== undefined)
            a.weeklyMinutes = minutes;
        const days = text.match(/\b(?:weekends?|weekdays?|every day|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\b/ig)?.join(' ');
        if (days)
            a.studyWeekdays = parseDays(days);
        if (a.targetGrade !== undefined || a.weeklyMinutes !== undefined || a.studyWeekdays !== undefined)
            a.change = true;
    }
    if (kind === 'commitment') {
        const title = quoted || commitmentTitle(text);
        if (/^(?:no[, ]+|actually[, ]+)?(?:it(?:'s| is)\s+)?(?:a |another )?new (?:one|commitment|shift|meeting|appointment|event)[.! ]*$/i.test(text) && a.title)
            return;
        if (title && !a.title)
            a.title = title;
        if (date)
            a.date = date;
        if (range) {
            a.startTime = range.startTime;
            a.endTime = range.endTime;
            a.endNextDay = !!range.endNextDay;
        }
        else if (clock) {
            if (waiting === 'end') {
                a.endTime = clock;
                a.endNextDay = clock === '00:00';
            } else
                a.startTime = clock;
        }
        const bare = normalizedText.trim().match(/^(?:at\s+|from\s+|until\s+|to\s+)?(\d{1,2})(?:\s*(am|pm))?[.! ]*$/i);
        if (task.pendingHour && /\b(?:am|pm|morning|evening|night|afternoon)\b/i.test(text)) {
            const h = task.pendingHour.hour % 12 + (/\b(?:pm|evening|night|afternoon)\b/i.test(text) ? 12 : 0);
            a[task.pendingHour.field] = `${String(h).padStart(2, '0')}:00`;
            task.pendingHour = undefined;
        }
        else if (bare && Number(bare[1]) >= 1 && Number(bare[1]) <= 12) {
            const field = waiting === 'end' ? 'endTime' : 'startTime', hour = Number(bare[1]);
            if (bare[2] || /party|night|evening/i.test(String(a.title)))
                a[field] = `${String(hour % 12 + (bare[2]?.toLowerCase() === 'am' ? 0 : 12)).padStart(2, '0')}:00`;
            else
                task.pendingHour = { field, hour };
        }
        if (a.date && a.startTime)
            a.start = localTimestamp(String(a.date), String(a.startTime), ctx.profile.timezone);
        const minutes = parseMinutesMention(normalizedText);
        if (minutes !== undefined && a.start && !range && (waiting === 'end' || /\b(?:for|lasts?|duration)\b/i.test(text))) {
            a.end = new Date(Date.parse(String(a.start)) + minutes * 60000).toISOString();
            a.endTime = undefined;
        }
        if (a.date && a.endTime)
            a.end = localTimestamp(a.endNextDay ? addDays(String(a.date), 1) : String(a.date), String(a.endTime), ctx.profile.timezone);
    }
    if (kind === 'availability') {
        const days = text.match(/\b(?:weekends?|weekdays?|every day|(?:mon|tues|wednes|thurs|fri|satur|sun)day(?:s)?)\b/ig)?.join(' ');
        if (days)
            a.days = days;
        if (range) {
            a.startTime = range.startTime;
            a.endTime = range.endTime;
        }
        const blocked = /\b(?:unavailable|busy|no study|can't study|cannot study|rest days?|remove|block)\b/i.test(text);
        if (blocked)
            a.action = range ? 'remove' : /\b(?:unavailable|no study|can't study|cannot study|rest days?|all)\b/i.test(text) ? 'clear' : 'remove';
        else if (/\b(?:add|another|extra)\b/i.test(text))
            a.action = 'add';
        if (a.days && (a.action === 'clear' || a.startTime && a.endTime))
            a.availability = editAvailability(ctx.availability, parseDays(String(a.days)), (a.action || 'set') as 'clear' | 'add' | 'set' | 'remove', a.startTime as string, a.endTime as string);
    }
    if (kind === 'log') {
        const sessions = ctx.sessions.filter(s => s.status === 'planned' && s.date <= ctx.today && (!date || s.date === date) && (!course || s.courseId === course.id));
        if (sessions.length === 1)
            a.sessionId = sessions[0].id;
        else {
            const matches = recordMatches(text, sessions, s => [s.title, s.id]);
            if (matches.length === 1)
                a.sessionId = matches[0].id;
        }
        if (/\b(?:missed|skipped|didn't study|did not study)\b/i.test(text)) {
            a.status = 'missed';
            a.actualMinutes = 0;
        }
        else if (/\b(?:studied|completed|finished|managed)\b/i.test(text))
            a.status = 'completed';
        const minutes = parseMinutesMention(normalizedText);
        if (minutes !== undefined)
            a.actualMinutes = minutes;
    }
    if (kind === 'generate') {
        a.start ||= ctx.today;
        a.end ||= ctx.semester.end;
    }
    // Reject absent facts rather than manufacture them from model scores.
    task.waiting = Object.keys(capabilities[kind || '']?.fields || {}).find(key => a[key] === undefined);
    if (task.pendingHour)
        task.waiting = 'meridiem';
}
