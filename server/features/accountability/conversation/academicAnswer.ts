import { z } from 'zod';
import type { ApplicationServices } from '../../../../shared/services';
import type { StudentContext } from '../../../../shared/types';
import { intelligence } from '../../../ai/runtime';
import { academicOccurrences } from '../../../../shared/academicCalendar';
import { addDays, mentionedWeekdays } from './resolution';
import { say } from './responses';
import { recordMatches } from './matching';
export function needsAcademicFacts(service:string,question:string,ctx:StudentContext){
  const components=(ctx.academicActivities||[]).filter(a=>a.kind==='assessment');
  const namedCourse=recordMatches(question,ctx.courses,c=>[c.name,c.code]).length>0;
  return ['explain','updateStudentProfile','updateAcademicGoal','updateAvailability','saveCourse','saveAssessment','recordGrade'].includes(service)||service==='none'&&namedCourse||service==='getAcademicProgress'&&(namedCourse||recordMatches(question,[...ctx.assessments,...components],a=>[a.title]).length>0)||service==='getSchedule'&&recordMatches(question,components,a=>[a.title]).length>0;
}

// Semantic selection over computed facts lets unfamiliar questions use academic
// knowledge without asking a small model to invent an explanation or do math.
export async function academicAnswer(services: ApplicationServices, question: string, ctx: StudentContext) {
  const matches=recordMatches(question,ctx.courses,c=>[c.name,c.code]);
  const courses=(matches.length?matches:ctx.courses).slice(0,8);
  const facts = courses.flatMap(c => {
    const goal = ctx.goals.find(g => g.courseId === c.id);
    const logs = ctx.logs.filter(l => ctx.sessions.find(s => s.id === l.sessionId)?.courseId === c.id);
    return [`${c.name} (${c.code}): target ${goal?.targetGrade ?? c.targetGrade}%, difficulty ${c.difficulty}/5, confidence ${c.confidence}/5.`,
      `${c.name}: current displayed grade ${c.currentGrade}%; ungraded assessments are not evidence of failure.`,
      `${c.name}: goal ${goal?.weeklyMinutes ?? 0} minutes/week; permitted study weekdays ${goal?.studyWeekdays?.join(', ') || 'all saved availability days'}.`,
      `${c.name}: actual logged study ${logs.reduce((n, l) => n + l.actualMinutes, 0)} minutes; time passing does not prove completion.`,
      ...(c.details?[`${c.name}: stated instructors ${(c.details.instructors||[]).slice(0,3).join(', ')||'not recorded'}; contacts ${(c.details.contacts||[]).slice(0,3).join(', ')||'not recorded'}; location ${c.details.location||'not recorded'}.`]:[])];
  });
  facts.push(`Saved preferences: ${ctx.profile.preferredSessionMinutes}-minute study blocks, preferred time ${ctx.profile.studyPreference}, timezone ${ctx.profile.timezone}.`);
  const days=mentionedWeekdays(question);
  facts.push(...ctx.availability.filter(w=>!days.length||days.includes(w.weekday)).slice(0,14).map(w=>`Saved study availability: ${['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'][w.weekday-1]}, ${w.startTime}–${w.endTime}.`));
  const marks=recordMatches(question,ctx.assessments.filter(a=>courses.some(c=>c.id===a.courseId)),a=>[a.title]);
  facts.push(...marks.slice(0,8).map(a=>`${ctx.courses.find(c=>c.id===a.courseId)?.name}: ${a.title}, recorded mark ${a.gradePercent===null?'not reported':`${a.gradePercent}%`}, deadline ${a.dueDate}, course weight ${a.weightPercent}%.`));
  facts.push(...(ctx.academicActivities||[]).filter(a=>a.kind==='assessment'&&courses.some(c=>c.id===a.courseId)).slice(0,12).map(a=>`${ctx.courses.find(c=>c.id===a.courseId)?.name}: imported grading component ${a.title}; deadline ${a.dueDate||'unknown'}, percentage ${a.weightPercent===null||a.weightPercent===undefined?'unknown':`${a.weightPercent}%`}. Unknown values require source review.`));
  facts.push(...ctx.assessments.filter(a => courses.some(c=>c.id===a.courseId)&&a.gradePercent === null && a.dueDate >= ctx.today).sort((a,b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 12).map(a => `${ctx.courses.find(c => c.id === a.courseId)?.name}: ${a.title}, due ${a.dueDate}, weight ${a.weightPercent}%.`));
  const upcoming = academicOccurrences(ctx, ctx.today, addDays(ctx.today, 13));
  facts.push(...upcoming.filter(a=>courses.some(c=>c.id===a.courseId)).slice(0, 8).map(a => `${a.title}: ${a.start}–${a.end}, ${a.optional ? 'optional; no time reserved until attendance is chosen' : a.confirmed ? 'confirmed class; blocks study capacity' : 'unconfirmed'}.`));
  const simulation = await services.simulateScheduleChanges({ reason: 'Read-only explanation of current study capacity' });
  facts.push(`The current scheduling engine reports ${simulation.unscheduledMinutes} minutes of study demand that cannot fit; this simulation changed no records.`,
    'The deterministic planner prioritizes assessment urgency and weight, grade gap, difficulty, confidence and saved goals within real availability, fixed events and rest days. It preserves past/completed work; it is a greedy allocator, not a global optimum.');
  const result = await intelligence.generate({ name: 'academic.answer', maxTokens: 260,
    schema: z.object({ factIndices: z.array(z.literal(facts.map((_,i)=>i) as [number,...number[]])).min(1).max(6), nextQuestion: z.enum(['none', 'timing', 'minutes', 'course', 'officeHours']) }).strict(),
    instruction: 'Select the most relevant supplied facts to answer this academic question. Do not invent facts or consequences. For an explanation select the scheduling-policy fact and relevant actual records. For difficulty suggest a focused question; do not claim an alternative is feasible until simulated. Only use valid fact indices.',
    input: { question, facts: facts.map((text, index) => ({ index, text })) } });
  if (result.factIndices.some(i => i >= facts.length)) throw new Error('Unknown academic fact.');
  const followup = { none: '', timing: 'Would different study days or shorter sessions help?', minutes: 'How many minutes per week would be realistic?', course: 'Which course should we focus on?', officeHours: 'Would you like to review a specific office-hour opportunity?' }[result.nextQuestion];
  return say(`${[...new Set(result.factIndices)].map(i => facts[i]).join('\n')}${followup ? `\n${followup}` : ''}`, { tool: 'academic_explanation', data: { factIndices: result.factIndices } });
}
