import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { academicDeadlines, academicOccurrences, activityLabels, calendarDay, calendarWeekday, classKinds, isClassKind, seriesAt } from '../../../shared/academicCalendar';
import { defaultCourseStudyMinutes, nextCourseColor } from '../../../shared/studyWorkload';
import type { ApplicationServices } from '../../../shared/services';
import { timetableCodeKey, timetableMeetingKey, type TimetableMeeting, type TimetablePlan, type TimetableSelection } from '../../../shared/timetable';
import { courseIdentityMatches } from '../../../shared/courseIdentity';
import type { AcademicActivity, ActivitySchedule, Course, StudentContext } from '../../../shared/types';
import type { Store } from '../../core/store';
import { ServiceError } from '../../core/errors';
import { evidenceSchema } from './academicSchema';
import { protectedMeetings, validateActivity } from './activities';
import { changedBlockDates, previewAfterEdit } from './services';

const id=z.string().min(1).max(200),date=z.iso.date(), time=z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const timetableFileSchema=z.object({filename:z.string().min(1).max(240).regex(/\.(?:png|jpe?g|webp|pdf|ics)$/i),
  base64:z.string().min(4).max(10_666_668).regex(/^[A-Za-z0-9+/]+={0,2}$/)}).strict();
export const meetingSchema=z.object({id,code:z.string().trim().max(30),name:z.string().trim().max(100).optional(),courseId:id.optional(),kind:z.enum(classKinds),
  section:z.string().trim().max(80).optional(),location:z.string().trim().max(300).optional(),delivery:z.string().trim().max(100).optional(),
  day:z.number().int().min(1).max(7).optional(),start:time.optional(),end:time.optional(),
  recurrence:z.object({start:date,end:date.optional(),interval:z.number().int().min(1).max(16),excluded:z.array(date).max(300).optional()}).strict(),
  evidence:evidenceSchema.element.optional(),issues:z.array(z.string().max(500)).max(15),timing:z.enum(['written','grid']).optional(),
  include:z.boolean(),reviewed:z.boolean().optional(),replaceId:id.optional(),keepSeparate:z.boolean().optional()}).strict().partial({recurrence:true});
export const timetableSelectionSchema=z.object({semesterId:id,sourceRevision:z.number().int().nonnegative(),useSemesterDates:z.boolean(),
  meetings:z.array(meetingSchema).max(300).refine(rows=>new Set(rows.map(row=>row.id)).size===rows.length,'Rows must have unique IDs.')}).strict();

const max = (a:string,b:string) => a>b?a:b;
const min = (a:string,b:string) => a<b?a:b;
const sectionKey = (value?:string) => value?.trim().toUpperCase().replace(/[^A-Z0-9]/g,'') || '';
const sectionMatches = (a?:string,b?:string) => !a || !b || sectionKey(a)===sectionKey(b);
const kindMatches = (a:AcademicActivity['kind'],b:TimetableMeeting['kind']) => a===b || a==='class' || b==='class';
const overlap = (a:{start:string;end:string},b:{start:string;end:string}) => Date.parse(a.start)<Date.parse(b.end) && Date.parse(b.start)<Date.parse(a.end);

function selectedSchedule(row:TimetableMeeting,s:StudentContext):ActivitySchedule | undefined {
  if (!row.day || !row.start || !row.end || row.start>=row.end) return;
  const anchor=row.recurrence?.start || s.semester.start, interval=row.recurrence?.interval||1;
  let start=max(anchor,s.semester.start),end=min(row.recurrence?.end||s.semester.end,s.semester.end);
  const anchorMonday=Date.parse(calendarDay(anchor,1-calendarWeekday(anchor)));
  // Preserve the original week parity when an ICS series starts before the term.
  while (start<=end && (calendarWeekday(start)!==row.day || Math.round((Date.parse(calendarDay(start,1-calendarWeekday(start)))-anchorMonday)/604800000)%interval!==0)) start=calendarDay(start,1);
  if (start>end) return;
  return {startDate:start,endDate:end,weekdays:[row.day],startTime:row.start,endTime:row.end,intervalWeeks:interval};
}

export function planImport(s:StudentContext,input:TimetableSelection) {
  const plan: TimetablePlan={actions:[],courses:[],missing:[],conflicts:[],savedBreaks:(s.academicExceptions||[]).map(({title,startDate,endDate})=>({title,startDate,endDate}))};
  const represented=new Set<string>(),addedIds=new Set<string>(),updatedIds=new Set<string>(), batches=new Map<string,string>();
  const existing=structuredClone(s.academicActivities||[]);
  const existingCourses=[...s.courses];
  const structuredRows:TimetableMeeting[]=[];
  const revisionDate=max(s.today,s.semester.start);
  const bounded=(row:TimetableMeeting)=>!!row.recurrence?.end && row.recurrence.end>row.recurrence.start;
  const reviewedOrder=[...input.meetings].sort((a,b)=>Number(bounded(b))-Number(bounded(a)));
  for (const row of reviewedOrder) {
    const action = (status:TimetablePlan['actions'][number]['status'],message:string,replaceId?:string) => {
      plan.actions.push({id:row.id,status,message,replaceId});
      if (bounded(row) && ['add','keep','update'].includes(status)) structuredRows.push(row);
    };
    if (!row.include) { action('skip','Leave out of this import.'); continue; }
    if (row.issues.length && !row.reviewed) { action('review','Review the source details first.'); continue; }
    const code=timetableCodeKey(row.code);
    if (!code && !row.courseId) { action('review','Choose or enter a course.'); continue; }
    const matching=row.courseId?s.courses.filter(c=>c.id===row.courseId):courseIdentityMatches({code:row.code,name:row.name},
      s.courses.map(c=>({id:c.id,code:c.code,name:c.name,crossListedCodes:c.details?.crossListedCodes}))).flatMap(match => s.courses.filter(c=>c.id===match.id));
    if (matching.length>1 || row.courseId && !matching.length) { action('review','Choose which saved course this belongs to.'); continue; }
    let course=matching[0] as Course|undefined;
    const asynchronous=/\basynchronous\b/i.test(row.delivery||'') && !row.start && !row.end;
    const schedule=asynchronous ? undefined : selectedSchedule(row,s);
    if (!asynchronous && !schedule) { action('review','Check the meeting day, times, and whether it falls within this semester.'); continue; }
    const documented=structuredRows.find(item=>!row.recurrence && timetableCodeKey(item.code)===code && item.courseId===row.courseId &&
      item.day===row.day && item.start===row.start && item.end===row.end && kindMatches(item.kind,row.kind) && sectionMatches(item.section,row.section));
    if (documented && (!row.location || documented.location?.toUpperCase()===row.location.toUpperCase())) {
      action('keep','The calendar file supplies dates for this meeting.'); continue;
    }
    if (!asynchronous && !row.recurrence?.end && !input.useSemesterDates) { action('review','Confirm the semester dates and recurrence assumptions.'); continue; }
    const known=course ? existing.filter(a=>a.courseId===course!.id && !a.optional && isClassKind(a.kind)) : [];
    const previouslyImported=existing.find(a=>a.timetableSources?.includes(row.id));
    if (previouslyImported) {
      represented.add(previouslyImported.courseId);
      action('keep','Already imported. Saved corrections are kept.'); continue;
    }
    if (course) represented.add(course.id);
    if (asynchronous && course) {
      if (!course.details?.delivery) {
        course.details = { ...course.details, delivery: row.delivery };
        action('update','Add the reviewed online delivery mode.');
      } else {
        action('keep','Course is already saved. No calendar block is needed.');
      }
      continue;
    }
    const key=timetableMeetingKey({...row,courseId:course?.id,code:course?.code||row.code});
    const earlier=batches.get(key);
    if (earlier!==undefined) {
      if (earlier && row.location && earlier.toUpperCase()!==row.location.toUpperCase()) { action('review','Another source gives a different room for this meeting. Keep the correct row.'); continue; }
      action('keep','Same meeting appears more than once.'); continue;
    }
    const same=known.find(a=>[a,seriesAt(a,revisionDate)].some(saved=>saved.schedule && schedule &&
      kindMatches(saved.kind,row.kind) && sectionMatches(saved.section,row.section) && saved.schedule.weekdays.includes(row.day!) &&
      saved.schedule.startTime===row.start && saved.schedule.endTime===row.end && (saved.schedule.intervalWeeks||1)===(schedule.intervalWeeks||1) &&
      (!row.recurrence || saved.schedule.startDate<=schedule.startDate && saved.schedule.endDate>=schedule.endDate &&
        (schedule.intervalWeeks===1 || (Date.parse(schedule.startDate)-Date.parse(saved.schedule.startDate))%(604800000*schedule.intervalWeeks!)===0) &&
        (row.recurrence.excluded||[]).every(date=>a.exceptions?.some(exception=>exception.date===date&&exception.patch.cancelled)))));
    if (same && !row.replaceId && (!row.location || !same.location || row.location.localeCompare(same.location,undefined,{sensitivity:'accent'})===0)) {
      action('keep','This meeting is already on the saved timetable.'); continue;
    }
    const related=known.filter(activity=>{
      const saved=seriesAt(activity,revisionDate);
      return saved.schedule && !saved.cancelled && saved.schedule.endDate>=revisionDate && schedule &&
        saved.schedule.startDate<=schedule.endDate && saved.schedule.endDate>=schedule.startDate &&
        (saved.schedule.weekdays.length===1 || same?.id===activity.id) && kindMatches(saved.kind,row.kind) && sectionMatches(saved.section,row.section) &&
        (saved.schedule.weekdays.includes(row.day!) || !!saved.section && sectionKey(saved.section)===sectionKey(row.section) &&
          saved.schedule.startTime===row.start && saved.schedule.endTime===row.end);
    });
    if (related.length && !row.replaceId && !row.keepSeparate) {
      action('review',related.length===1 ? `Saved ${related[0].title} uses ${related[0].schedule?.startTime}–${related[0].schedule?.endTime}${related[0].location ? ` at ${related[0].location}` : ''}. Choose what to keep.` : 'Several saved meetings may match. Resolve them in the course timetable or keep this as a separate meeting.',related.length===1?related[0].id:undefined);
      continue;
    }
    const target=row.replaceId && related.some(a=>a.id===row.replaceId) ? s.academicActivities?.find(a=>a.id===row.replaceId) : undefined;
    if (row.replaceId && (!target || updatedIds.has(target.id) || !schedule || schedule.endDate<revisionDate || target.schedule!.weekdays.length>1)) {
      action('review','This saved series cannot be updated by this row. Edit it in the course timetable.'); continue;
    }
    const incomplete=known.filter(a=>!a.schedule && !a.confirmed && kindMatches(a.kind,row.kind) && sectionMatches(a.section,row.section));
    const candidateSections=new Set(input.meetings.filter(item=>item.include && kindMatches(row.kind,item.kind) &&
      (item.courseId ? item.courseId===course?.id : timetableCodeKey(item.code)===code)).map(item=>sectionKey(item.section)).filter(Boolean));
    const fill=!asynchronous && incomplete.length===1 && (incomplete[0].section || candidateSections.size<=1) && !updatedIds.has(incomplete[0].id)
      ? s.academicActivities?.find(item=>item.id===incomplete[0].id) : undefined;
    if (!course) {
      course={id:randomUUID(),code:row.code,name:row.name||row.code,difficulty:3,confidence:3,color:nextCourseColor(s.courses.map(c=>c.color)),
        currentGrade:0,targetGrade:80,details:asynchronous?{delivery:row.delivery}:undefined};
      s.courses.push(course);plan.courses.push(course.code);
      s.goals.push({id:randomUUID(),courseId:course.id,targetGrade:course.targetGrade,weeklyMinutes:defaultCourseStudyMinutes});
    }
    batches.set(timetableMeetingKey({...row,courseId:course.id}),row.location||'');
    if (asynchronous) { action('add','Add this course without a calendar block.'); continue; }
    const title=`${course.code} ${activityLabels[row.kind]}`;
    const evidence=row.evidence ? [row.evidence] : undefined;
    const cancelled=(row.recurrence?.excluded||[]).filter(date=>date>=schedule!.startDate && date<=schedule!.endDate)
      .map(date=>({date,patch:{cancelled:true as const}}));
    const activity:AcademicActivity={id:fill?.id||target?.id||randomUUID(),courseId:course.id,kind:row.kind,title,optional:false,confirmed:true,
      section:row.section,location:row.location,delivery:row.delivery,schedule,evidence,exceptions:cancelled,timetableSources:[row.id]};
    if (target) {
      target.changes=[...(target.changes||[]),{from:revisionDate,patch:{schedule,title,kind:row.kind,location:row.location,section:row.section,delivery:row.delivery}}];
      target.timetableSources=[...(target.timetableSources||[]),row.id];
      target.evidence=[...(target.evidence||[]),...(evidence||[])].slice(-30);
      target.exceptions=[...(target.exceptions||[]),...cancelled.filter(item=>item.date>=revisionDate && !target.exceptions?.some(saved=>saved.date===item.date))];
      validateActivity(s,target);updatedIds.add(target.id);
    } else if (fill) {
      Object.assign(fill,activity,{evidence:[...(fill.evidence||[]),...(evidence||[])].slice(-30)});
      validateActivity(s,fill);updatedIds.add(fill.id);
    } else {
      validateActivity(s,activity);(s.academicActivities||=[]).push(activity);addedIds.add(activity.id);
    }
    action(fill||target?'update':'add',target?'Update the remaining series and retain its history.' : fill?'Fill the missing class time on the saved course.' : 'Add this meeting.');
  }
  plan.missing=existingCourses.filter(c=>!represented.has(c.id) && !/asynchronous/i.test(c.details?.delivery||'')).map(c=>c.code);
  const upcoming = academicOccurrences(s,s.semester.start,s.semester.end).filter(row=>row.confirmed&&!row.optional).sort((a,b)=>a.start.localeCompare(b.start));
  const deadlines = academicDeadlines(s);
  const conflicts=new Set<string>();
  const changed=(meeting:typeof upcoming[number])=>addedIds.has(meeting.activityId)||updatedIds.has(meeting.activityId)&&meeting.date>=revisionDate;
  let active:typeof upcoming=[];
  for (const meeting of upcoming) {
    active=active.filter(other=>other.end>meeting.start);
    for (const other of active) if (changed(meeting)||changed(other)) conflicts.add(`${other.title} overlaps ${meeting.title}.`);
    active.push(meeting);
    if (!changed(meeting)) continue;
    for (const other of [...s.commitments.filter(other=>overlap(meeting,other)),...deadlines.filter(other=>other.start && other.end && overlap(meeting,{start:other.start,end:other.end}))]) {
      conflicts.add(`${meeting.title} overlaps ${other.title}.`);
    }
  }
  plan.conflicts=[...conflicts];
  return plan;
}

function verify(s:StudentContext,input:TimetableSelection) {
  if (s.semester.id!==input.semesterId || s.revision!==input.sourceRevision) throw new ServiceError('STALE','The semester changed. Refresh the timetable preview before confirming.');
}

export function timetableServices(store:Store):Pick<ApplicationServices,'extractTimetable'|'previewTimetable'|'confirmTimetable'> {
  return {
    async extractTimetable(raw) {
      const input=timetableFileSchema.parse(raw),zone=store.read().profile.timezone;
      const {extractTimetable}=await import('./timetableExtraction');
      return extractTimetable(input,zone);
    },
    async previewTimetable(raw) {
      const input=timetableSelectionSchema.parse(raw),draft=store.read();
      verify(draft,input);
      return planImport(draft,input);
    },
    async confirmTimetable(raw) {
      const input=timetableSelectionSchema.parse(raw);
      const draft=store.read();verify(draft,input);
      const review=planImport(draft,input);
      if (review.conflicts.length || review.actions.some(action=>action.status==='review')) throw new ServiceError('CONFLICT','Resolve the timetable review items before saving.');
      if (review.actions.every(action=>action.status==='keep'||action.status==='skip')) return {changed:0,courses:0};
      return store.mutate(state=>{
        verify(state,input);
        const before=protectedMeetings(state);
        const plan=planImport(state,input);
        if (plan.conflicts.length || plan.actions.some(action=>action.status==='review')) throw new ServiceError('CONFLICT','Resolve the timetable review items before saving.');
        const changed=plan.actions.filter(action=>action.status==='add'||action.status==='update').length;
        if (changed) previewAfterEdit(state,'Timetable imported: reconcile study around classes',{repairDates:changedBlockDates(state,before,protectedMeetings(state))});
        return {changed,courses:plan.courses.length};
      });
    }
  };
}
