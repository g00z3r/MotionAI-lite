import { randomUUID } from 'node:crypto';
import type { Commitment, CommitmentChange } from '../../../shared/types';
import { instant, isAllDayEvent, localParts } from '../../../shared/calendarTime';
import { academicDeadlines, academicOccurrences, calendarDay } from '../../../shared/academicCalendar';
import type { StudentContext } from '../../../shared/types';
import { requireRecord, ServiceError } from '../../core/errors';
import { commitmentInput } from '../../core/validation';
import { savePlanningAvailability } from './planning';
import { changedBlockDates, previewAfterEdit } from './services';
export function addCommitmentToDraft(state: StudentContext, input: Omit<Commitment,'id'|'seriesId'>) {
    const commitment:Commitment = { id: randomUUID(), ...commitmentInput.parse(input) };
    if(commitment.allDay&&!isAllDayEvent(commitment.start,commitment.end,state.profile.timezone))throw new ServiceError('INVALID_INPUT','All-day events must begin and end at local midnight.');
    state.commitments.push(commitment);
    return commitment;
}

export function changeCommitment(state: StudentContext, input: Commitment | { id: string }, adapt = true) {
    const old = requireRecord(state.commitments.find(c => c.id === input.id), 'Commitment');
    const next = 'title' in input ? { ...old, ...commitmentInput.parse(input), id: old.id } : undefined;
    savePlanningAvailability(state, { availability: state.availability, commitments: state.commitments.flatMap(c => c.id !== old.id ? [c] : next ? [next] : []) }, false);
    if (adapt) previewAfterEdit(state,'Commitment updated: fit study around the calendar',{repairDates:changedBlockDates(state,[old],next?[next]:[])});
    return next;
}

export function stageCommitment(state: StudentContext, change: CommitmentChange) {
    const existing = change.kind === 'add' ? undefined : requireRecord(state.commitments.find(c => c.id === change.id), 'Commitment');
    const zone = state.profile.timezone;
    if (existing && localParts(Date.parse(existing.start), zone).date < state.today) {
        throw new ServiceError('HISTORY_PROTECTED', 'Past commitments cannot be changed.');
    }
    if (change.kind === 'remove') {
        changeCommitment(state, change, false);
        return 'Commitment removed: recalculate available study time';
    }
    const values = commitmentInput.parse(change);
    if(change.kind==='add'&&change.timeOff)values.category='timeOff';
    const start = Date.parse(values.start);
    const end = Date.parse(values.end);
    const startLocal = localParts(start, zone);
    const endLocal = localParts(end, zone);
    const first = startLocal.date;
    let last = localParts(end - 1, zone).date;
    if(values.allDay&&!isAllDayEvent(values.start,values.end,zone)) {
      throw new ServiceError('INVALID_INPUT','All-day events must begin and end at local midnight.');
    }
    const recurrence=change.kind==='add'?change.recurrence:undefined;
    if(recurrence&&(recurrence.until<first||recurrence.until>state.semester.end||first!==last||start%60000!==0||end%60000!==0||values.category==='timeOff')){
      throw new ServiceError('INVALID_INPUT','Weekly events must fit one local day and repeat within this semester.');
    }
    const seriesId=recurrence?randomUUID():undefined;
    const events=[values];
    if(recurrence){
      const step=7*(recurrence.intervalWeeks||1);
      for(let date=calendarDay(first,step);date<=recurrence.until;date=calendarDay(date,step)){
        if(events.length>=104)throw new ServiceError('INVALID_INPUT','Choose a repeat range with at most 104 occurrences.');
        const endDate=first===endLocal.date?date:calendarDay(date,1);
        try {
          events.push({...values,start:new Date(instant(date,startLocal.minutes,zone)).toISOString(),end:new Date(instant(endDate,endLocal.minutes,zone)).toISOString()});
        } catch {
          throw new ServiceError('INVALID_DATE','A recurring time falls in a daylight-saving clock gap on '+date+'. Choose another time.');
        }
        last=date;
      }
    }
    if (first < state.today || first < state.semester.start || last > state.semester.end) {
        throw new ServiceError('INVALID_DATE', 'Choose a current or future period within the semester.');
    }
    const conflicts = [
        ...state.commitments.filter(c => c.id !== existing?.id),
        ...academicOccurrences(state, first, last).filter(a => a.confirmed && !a.optional),
        ...academicDeadlines(state),
        ...state.sessions.filter(s => s.status === 'completed' && s.mode === 'timed')
    ].filter(event => 'start' in event && 'end' in event && event.start && event.end &&
        events.some(values=>Date.parse(values.start)<Date.parse(event.end!)&&Date.parse(values.end)>Date.parse(event.start!)));
    if (conflicts.length) {
        throw new ServiceError('PROTECTED_CONFLICT', 'This period overlaps ' + conflicts.slice(0, 4).map(c => c.title).join(', ') + '. Choose another period or explicitly edit the affected commitment first.');
    }
    if (change.kind === 'edit') {
        changeCommitment(state, { id: change.id, ...values }, false);
        return 'Commitment updated: reconcile study around the new time';
    }
    for(const event of events){const saved=addCommitmentToDraft(state,event);if(seriesId)saved.seriesId=seriesId;}
    return change.timeOff ? 'Time off: rebalance outstanding study around protected time' : 'Commitment added: reconcile study around protected time';
}
