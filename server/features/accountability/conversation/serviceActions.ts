import type { ApplicationServices, ServiceName } from '../../../../shared/services';
import type { StudentContext } from '../../../../shared/types';
import type { AssistantResponse } from './state';
import { schemas } from '../../../core/validation';
import { ServiceError } from '../../../core/errors';
import { capabilities } from './capabilities';
import { describeProposal } from './resolution';
import { say, buildProposalCard } from './responses';
import { localParts } from '../../../../shared/calendarTime';
const allowed = new Set(Object.values(capabilities).map(c => c.service));
export function describeChange(service: string, a: Record<string, unknown>, ctx: StudentContext): string {
    const course = ctx.courses.find(c => c.id === a.courseId);
    if (service === 'saveCourse')
        return `${a.name} (${a.code}), target ${a.targetGrade}%, difficulty ${a.difficulty}/5, confidence ${a.confidence}/5, color ${a.color}`;
    if (service === 'saveAssessment')
        return `${course?.name || 'Course'}: ${a.title}, due ${a.dueDate}, worth ${a.weightPercent}%${a.start ? `, ${a.start}–${a.end}` : ''}`;
    if (service === 'saveDocument')
        return `${a.title} for ${course?.name || 'the selected course'}${a.filename ? `, file ${a.filename}` : ''}`;
    if (service === 'removeDocument')
        return ctx.documents.find(d => d.id === a.id)?.title || 'the selected document';
    if (service === 'recordGrade')
        return `${ctx.assessments.find(r => r.id === a.assessmentId)?.title || 'Assessment'}: ${a.gradePercent}%`;
    if (service === 'updateAcademicGoal') {
        const goal = ctx.goals.find(g => g.id === a.goalId);
        const days = a.studyWeekdays === null ? 'any day' : Array.isArray(a.studyWeekdays) ? a.studyWeekdays.map(d => ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][Number(d) - 1]).join(', ') : '';
        return `${ctx.courses.find(c => c.id === goal?.courseId)?.name}: target ${a.targetGrade ?? goal?.targetGrade}%, ${a.weeklyMinutes ?? goal?.weeklyMinutes} minutes per week${days ? `, study on ${days}` : ''}`;
    }
    if (service === 'updateStudentProfile') {
        const patch = a.patch as Record<string, unknown>;
        return [patch.name ? `name ${patch.name}` : '', patch.preferredSessionMinutes ? `${patch.preferredSessionMinutes}-minute sessions` : '', patch.studyPreference ? `study in the ${patch.studyPreference}` : ''].filter(Boolean).join(', ');
    }
    if (service === 'createSemester' || service === 'updateSemester')
        return `${a.label}: ${a.start}–${a.end}`;
    if (service === 'selectSemester')
        return ctx.semester.id === a.id ? ctx.semester.label : 'the selected semester';
    if (service === 'updateAvailability')
        return (a.availability as {
            weekday: number;
            startTime: string;
            endTime: string;
        }[]).map(w => `${['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][w.weekday - 1]} ${w.startTime}–${w.endTime}`).join('; ') || 'no study windows';
    if (service === 'addCommitment' || service === 'editCommitment') {
        const start=localParts(Date.parse(String(a.start)),ctx.profile.timezone);
        const end=localParts(Date.parse(String(a.end)),ctx.profile.timezone);
        const time=(m:number)=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
        return `${a.title}, ${start.date} ${time(start.minutes)}–${end.date===start.date?'':`${end.date} `}${time(end.minutes)}`;
    }
    if (service === 'generateSemesterPlan')
        return `${a.start}–${a.end}`;
    if(service==='logStudySession'){
        const session=ctx.sessions.find(s=>s.id===a.sessionId);
        return `${ctx.courses.find(c=>c.id===session?.courseId)?.name||'Course'} ${session?.title||'study session'} on ${session?.date||'the selected day'}: ${a.actualMinutes} actual minutes, ${a.status}; planned ${session?.durationMinutes??'unknown'} minutes`;
    }
    if(service==='attendAcademicOpportunity')return `${ctx.academicActivities?.find(x=>x.id===a.activityId)?.title||'Academic opportunity'} on ${a.date}`;
    if(service==='saveAcademicActivity') {
        const activity=a.activity as Record<string,unknown>, schedule=activity.schedule as Record<string,unknown>|undefined;
        return `${activity.title} (${activity.kind}) for ${ctx.courses.find(c=>c.id===activity.courseId)?.name||'the selected course'}; ${activity.optional?'optional':'mandatory'}, ${activity.confirmed?'confirmed':'unconfirmed'}${schedule?`; ${schedule.startDate}–${schedule.endDate}, ${(schedule.weekdays as number[]).map(d=>['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'][d-1]).join(', ')}, ${schedule.startTime}–${schedule.endTime}`:'; timing unknown'}`;
    }
    if(service==='editAcademicActivity') {
        const title=ctx.academicActivities?.find(x=>x.id===a.id)?.title||'Academic activity';
        const patch=a.patch as {cancelled?:boolean};
        if (a.scope==='one' && patch.cancelled!==undefined) return `${title} on ${a.date} ${patch.cancelled?'cancelled':'restored'}`;
        return `${title}; ${a.scope} from ${a.date}; changes ${JSON.stringify(a.patch)}`;
    }
    return typeof a.reason === 'string' ? a.reason : '';
}
export async function runServiceAction(services: ApplicationServices, service: string, args: Record<string, unknown>): Promise<AssistantResponse> {
    if (!allowed.has(service as ServiceName))
        throw new ServiceError('INVALID_INPUT', 'Unknown conversational capability.');
    const name = service as ServiceName;
    const parsed = schemas[name].parse(args);
    const before = await services.getStudentContext({});
    const data = await (services[name] as (input: unknown) => Promise<unknown>)(parsed);
    if (name === 'logStudySession') await services.previewScheduleChanges({ reason: 'Study report: reconcile actual progress through the academic engine' });
    const ctx = await services.getStudentContext({});
    const proposal = ctx.proposals.at(-1);
    const schedule = proposal && !before.proposals.some(p => p.id === proposal.id) ? describeProposal(ctx, proposal) : undefined;
    const saved = data as Record<string, unknown>;
    const label = Object.values(capabilities).find(c => c.service === name)!.label;
    const detail = describeChange(name, parsed as Record<string, unknown>, ctx);
    return say(`${label}${detail ? `: ${detail}` : ''}. ${schedule?.message || ''}`, { tool: name, mutated: ctx.revision !== before.revision, data: { result: data }, ...(schedule ? { schedule, card: buildProposalCard(schedule) } : {}) });
}
