import { academicOccurrences } from '../../../../shared/academicCalendar';
import { localParts } from '../../../../shared/calendarTime';
import type { StudentContext } from '../../../../shared/types';
import { findMentionedCourse } from './entities';
import type { Meaning } from './language';
import type { SessionState } from './state';
import { recordMatches } from './matching';
import { say } from './responses';

const removalRequest = /(?:^|[.!]\s+)(?:(?:please|actually|okay)[, ]+|(?:can|could|would|will) you\s+)*(?:cancel|remove|delete|drop|clear|wipe|get rid of)\b/i;
const reportedCancellation = /\b(?:is|was|were|got|has been)\s+(?:cancel(?:led|ed)?|called off)\b/i;

export function resolveRemoval(text: string, ctx: StudentContext, meaning: Meaning, session: SessionState) {
  const open = session.classCancellation;
  const newRequest = removalRequest.test(text) || reportedCancellation.test(text);
  const answer = open && !newRequest && !meaning.question && !meaning.actionAuthorized
    && (meaning.dates.length === 1 || findMentionedCourse(ctx,text) || recordMatches(text, ctx.academicActivities || [], a => [a.title]).length);
  if (!answer && !newRequest) {
    if (meaning.question || meaning.actionAuthorized || /^(?:never ?mind|forget it|scratch that|stop)[.! ]*$/i.test(text)) session.classCancellation = undefined;
    return null;
  }
  if (meaning.negative || meaning.uncertain || meaning.hypothetical || !answer && !meaning.actionAuthorized) return null;
  session.classCancellation = undefined;
  if (answer && open.revision !== ctx.revision) return say('The planner changed since that question. Please name the class and date again.');
  const date = meaning.dates[0] || (answer ? open.date : undefined);
  const description = answer ? `${text} ${open.text}` : text;
  const course = ctx.courses.find(c => c.name === (findMentionedCourse(ctx, text) || findMentionedCourse(ctx, description)));
  const bulk = /\b(?:all|every|entire|whole|everything)\b/i.test(text);
  const range = /\b(?:week|month|calendar|schedule|everything)\b/i.test(text);
  if (bulk && range && !(course && /\b(?:series|occurrences|lectures|tutorials|labs|classes)\b/i.test(text)))
    return say('Bulk calendar removal is unavailable. Tell me the event, class occurrence or study-plan change you want to address.');
  const activities = (ctx.academicActivities || []).filter(a => a.schedule && (!course || a.courseId === course.id));
  const named = recordMatches(text, activities, a => {
    const owner = ctx.courses.find(c => c.id === a.courseId)?.name.toLowerCase();
    const label = owner ? a.title.toLowerCase().replace(owner, '').trim() : a.title;
    return label ? [label] : [];
  });
  const personal = recordMatches(description, ctx.commitments, c => [c.title]);
  if (bulk && course && !named.length && !/\b(?:commitments?|appointments?|documents?|files?|study|sessions?)\b/i.test(text))
    return say('I can’t delete a course and its records together. I can help adjust its future study plan or address a specific class or commitment.');

  if (date && meaning.dates.length <= 1 && !bulk && (course || named.length)) {
    const occurrences = academicOccurrences(ctx, date, date);
    const possible = occurrences.filter(o => named.length ? named.some(a => a.id === o.activityId) : o.courseId === course?.id && !o.optional);
    const otherAcademicRecord = /\b(?:study|prep|exam|midterm|quiz|essay|assignment|deadline|assessment)\b/i.test(text);
    if (possible.length && (named.length || !otherAcademicRecord)) {
      const labels = possible.map(o => o.title).join(', ');
      if (possible.length !== 1 || personal.some(c => localParts(Date.parse(c.start), ctx.profile.timezone).date === date)) {
        session.classCancellation = {text:description.slice(0,1000),date,revision:ctx.revision};
        return say('Which event on ' + date + ' should I cancel? ' + labels + '.');
      }
      const [occurrence] = possible;
      if (date < ctx.today) return say('That class occurrence is in the past. Past academic records are preserved.');
      const summary = 'Cancel ' + occurrence.title + ' on ' + date + '? Other occurrences will stay scheduled.';
      return say(summary, {status:'needs_confirmation', pendingAction:{
        tool:'service_action', title:'Cancel class occurrence', summary,
        args:{service:'editAcademicActivity', input:{id:occurrence.activityId,date,scope:'one',patch:{cancelled:true}}},
      }});
    }
  }
  if (/\b(?:study (?:blocks?|sessions?|time)|(?:midterm|exam|quiz)\s+review)\b/i.test(text) && !named.length && !personal.length)
    return say('I can propose moving planned study or adjusting a course’s study goal. Direct deletion of an individual study block is unavailable.');
  if (course && !personal.length && !bulk) {
    session.classCancellation = {text:description.slice(0,1000),date,revision:ctx.revision};
    if (answer && date) return say(`I found no matching ${course.name} class or commitment on ${date}. Is it listed under a different date or event name?`);
    return say(date ? `I couldn’t identify one class or commitment for ${course.name} on ${date}. What was the event called?` : `Which date should I check for ${course.name}?`);
  }
  return null;
}
