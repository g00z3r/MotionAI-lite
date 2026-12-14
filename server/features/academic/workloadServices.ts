import type { ApplicationServices } from '../../../shared/services';
import { calendarDay } from '../../../shared/academicCalendar';
import type { Store } from '../../core/store';
import { requireRecord, ServiceError } from '../../core/errors';
import { saveWorkloadSchema } from '../../core/validation';
import { forecastWorkload } from './workloadForecast';
import { previewAfterEdit } from './services';

export function workloadServices(store: Store): Pick<ApplicationServices,'getWorkloadOutlook'|'saveWorkload'> {
  return {
    async getWorkloadOutlook() { return forecastWorkload(store.read()); },
    saveWorkload: raw=>store.mutate(state=>{
      const input = saveWorkloadSchema.parse(raw);
      if (input.sourceRevision!==state.revision) throw new ServiceError('STALE_PROPOSAL','The workload changed. Refresh before saving.');
      const item=requireRecord(state.assessments.find(a=>a.id===input.assessmentId) ??
        state.academicActivities?.find(a=>a.id===input.assessmentId && a.kind==='assessment' && !a.aggregate && !a.optionalAssessment),'Assessment');
      const {releaseDate,finishDaysEarly}=input.workload;
      if (releaseDate && (releaseDate<state.semester.start || (item.dueDate && releaseDate>calendarDay(item.dueDate,-(finishDaysEarly??0)))))
        throw new ServiceError('INVALID_DATE','Choose a preparation start in the semester by the preferred finish.');
      const {minutesPerPage, ...workload}=input.workload;
      if (workload.source) {
        const course=requireRecord(state.courses.find(c=>c.id===item.courseId),'Course');
        const source=workload.source.normalize('NFKC').trim().toLowerCase();
        if (minutesPerPage!==undefined) course.readingPaces=[...(course.readingPaces??[]).filter(p=>p.source!==source),{source,minutesPerPage}];
        item.workload=workload;
      } else item.workload=input.workload;
      const previousEstimate=item.estimatedStudyMinutes;
      if (input.estimatedStudyMinutes===null) delete item.estimatedStudyMinutes;
      else item.estimatedStudyMinutes=input.estimatedStudyMinutes;
      if (input.remainingMinutes===null) delete item.remainingCorrection;
      else if (input.remainingMinutes!==undefined) {
        const ids=new Set(state.sessions.filter(s=>s.assessmentId===item.id && s.courseId===item.courseId).map(s=>s.id));
        const afterLogId=state.logs.filter(l=>ids.has(l.sessionId)).at(-1)?.id;
        item.remainingCorrection={minutes:input.remainingMinutes,...(afterLogId && {afterLogId})};
      } else if (item.estimatedStudyMinutes!==previousEstimate) {
        delete item.remainingCorrection;
      }
      previewAfterEdit(state,'Workload estimate or preparation window changed');
    }),
  };
}
