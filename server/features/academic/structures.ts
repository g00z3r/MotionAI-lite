import { randomUUID } from 'node:crypto';
import type { ApplicationServices } from '../../../shared/services';
import { assessmentGroupId, assessmentGroups } from '../../../shared/syllabusReview';
import { requireRecord, ServiceError } from '../../core/errors';
import type { Store } from '../../core/store';
import { validateClassConflicts } from './activities';
import { previewAfterEdit } from './services';
import { groupInput, completionInput, exceptionInput } from './academicSchema';

export function structureServices(store: Store): Pick<ApplicationServices,'saveAssessmentGroup'|'reportFlexibleAssessment'|'saveTeachingException'> {
  return {
    saveAssessmentGroup: raw => store.mutate(state => {
      const input = groupInput.parse(raw);
      requireRecord(state.courses.find(course => course.id===input.courseId), 'Course');
      const groups = assessmentGroups(state,input.courseId);
      const group = input.id ? requireRecord(groups.find(row=>row.id===input.id),'Assessment group') : undefined;
      const merge = input.mergeFromId ? requireRecord(groups.find(row=>row.id===input.mergeFromId),'Group to merge') : undefined;
      if (merge && (!group || group.id===merge.id || merge.flexible || merge.completions?.length)) {
        throw new ServiceError('INVALID_INPUT','Select a different group without a flexible requirement to merge.');
      }
      if (groups.some(row=>row.id!==group?.id&&row.id!==merge?.id&&row.title.toLowerCase()===input.title.toLowerCase())) {
        throw new ServiceError('CONFLICT','A group with this name already exists.');
      }
      const flexible = input.flexible;
      if (flexible) {
        const dates = [flexible.opens,flexible.closes,flexible.milestone?.before].filter((date):date is string=>!!date);
        if (dates.some(date=>date<state.semester.start||date>state.semester.end)||flexible.opens&&flexible.closes&&flexible.opens>flexible.closes||
          flexible.milestone&&flexible.count&&flexible.milestone.count>flexible.count) {
          throw new ServiceError('INVALID_INPUT','Check the requirement counts and semester dates.');
        }
      } else if (group?.completions?.length) throw new ServiceError('HISTORY_PROTECTED','A requirement with completion history must be retained.');
      const components = [...state.assessments,...(state.academicActivities||[]).filter(row=>row.kind==='assessment'&&!row.aggregate)]
        .filter(row=>row.courseId===input.courseId);
      for (const id of input.componentIds) requireRecord(components.find(row=>row.id===id), 'Assessment component');
      const ids = new Set(input.componentIds);
      const weight = components.filter(row=>ids.has(row.id)||merge&&assessmentGroupId(row,groups)===merge.id)
        .reduce((total,row)=>total+(row.weightPercent||0),0);
      if(input.weightPercent!==null&&weight>input.weightPercent+.01)throw new ServiceError('INVALID_INPUT','Component weights exceed the group total. Update the total or review the selected components.');
      const destination = group || { id:randomUUID(),courseId:input.courseId,kind:'assessment' as const,optional:true,confirmed:false,aggregate:true,title:input.title };
      for (const row of components) {
        const owner = assessmentGroupId(row,groups);
        if (ids.has(row.id) || merge && owner===merge.id) row.groupId=destination.id;
        else if (owner===destination.id) delete row.groupId;
        else continue;
        if ('parentTitle' in row) delete row.parentTitle;
      }
      Object.assign(destination,{title:input.title,weightPercent:input.weightPercent,dueDate:null,flexible,optionalAssessment:input.optional});
      if (!group) (state.academicActivities||=[]).push(destination);
      if (merge) state.academicActivities=state.academicActivities?.filter(row=>row.id!==merge.id);
      return destination;
    }),
    reportFlexibleAssessment: raw => store.mutate(state => {
      const {id,date,completed} = completionInput.parse(raw);
      const group = requireRecord(state.academicActivities?.find(row=>row.id===id&&row.aggregate&&row.flexible),'Flexible assessment');
      const rule = group.flexible!;
      const previous = group.completions || [];
      if (completed && (date>state.today||date<state.semester.start||date>state.semester.end||rule.opens&&date<rule.opens||rule.closes&&date>rule.closes)) {
        throw new ServiceError('INVALID_DATE','Choose a completed date in the assessment window.');
      }
      group.completions = completed ? [...new Set([...previous,date])].sort() : previous.filter(value=>value!==date);
      return group;
    }),
    saveTeachingException: raw => store.mutate(state => {
      const input = exceptionInput.parse(raw);
      if ('sourceRevision' in input && input.sourceRevision !== undefined && input.sourceRevision !== state.revision)
        throw new ServiceError('STALE_PROPOSAL','Review the affected classes again. The semester changed.');
      if(input.courseId)requireRecord(state.courses.find(course=>course.id===input.courseId),'Course');
      if (input.removeId) {
        const prior=requireRecord(state.academicExceptions?.find(row=>row.id===input.removeId&&row.courseId===input.courseId),'Teaching break');
        if (prior.startDate<state.today) throw new ServiceError('HISTORY_PROTECTED','A past or ongoing teaching break cannot be removed.');
        state.academicExceptions=state.academicExceptions?.filter(row=>row.id!==prior.id);
      } else if (input.exception) {
        const {title,startDate,endDate,kind}=input.exception;
        if (startDate<state.today||startDate<state.semester.start||endDate>state.semester.end||startDate>endDate||kind==='cancellation'&&startDate!==endDate) throw new ServiceError('INVALID_DATE','Choose current or future dates within the semester.');
        if (!state.academicExceptions?.some(row=>row.courseId===input.courseId&&row.startDate===startDate&&row.endDate===endDate&&row.title===title)) {
          (state.academicExceptions||=[]).push({id:randomUUID(),title,startDate,endDate,kind,courseId:input.courseId});
        }
      }
      validateClassConflicts(state);
      previewAfterEdit(state,'Semester teaching calendar updated');
      return state.academicExceptions||[];
    })
  };
}
