import { displayCourseCode } from '../../../shared/courseIdentity';
import { WorkspaceDateField } from './WorkspaceDateField';
import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BlockRecommendation, StudentContext } from '../../../shared/types';
import { services } from '../../api';
import { clockMinute, clockValue, shortDate } from './workspaceDates';

export type CalendarSlot = { date: string; start: number; end: number };
export type SaveCalendarDraft = (draft: CalendarSlot & { title: string; study?: BlockRecommendation }) => Promise<unknown>;

export function CalendarDraft({ slot, s, save, close, more }: {
  slot: CalendarSlot; s: StudentContext; save: SaveCalendarDraft; close: () => void;
  more: (values: { start: number; end: number; title: string }) => void;
}) {
  const id = useId();
  const [title, setTitle] = useState('');
  const [from, setFrom] = useState(clockValue(slot.start));
  const [until, setUntil] = useState(clockValue(slot.end % 1440));
  const [showTasks, setShowTasks] = useState(false);
  const [study, setStudy] = useState<BlockRecommendation>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const start = clockMinute(from);
  const end = clockMinute(until) || (until === '00:00' ? 1440 : 0);
  const minutes = end - start;
  const recommendations = useQuery({
    queryKey: ['draft-study', s.semester.id, s.revision, slot.date, minutes],
    queryFn: () => services.getBlockRecommendations({ date: slot.date, durationMinutes: minutes }),
    enabled: showTasks && minutes >= 15 && minutes <= 360
  });
  const titles = [...new Set(s.commitments.slice().reverse().map(event => event.title))].slice(0, 12);
  return <form className="calendar-inline-draft" aria-label="New calendar block" onKeyDown={event => {
    if (event.key === 'Escape' && !saving) close();
  }} onSubmit={async event => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await save({ date: slot.date, start, end, title: title.trim(), study });
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message.replace(/^[A-Z_]+: /, '') : 'Could not save the block.');
    } finally { setSaving(false); }
  }}>
    <div className="calendar-inline-fields">
      <strong>{shortDate(slot.date)}</strong>
      <input autoFocus aria-label="Block name" list={id} placeholder="Name this block" maxLength={study ? 150 : 200}
        required value={title} onChange={event => setTitle(event.target.value)}/>
      <datalist id={id}>{titles.map(value => <option key={value} value={value}/>)}</datalist>
      <label>From <WorkspaceDateField aria-label="Block starts" type="time" required value={from} onChange={event => setFrom(event.target.value)}/></label>
      <label>To <WorkspaceDateField aria-label="Block ends" type="time" required value={until} onChange={event => setUntil(event.target.value)}/></label>
      <button aria-label="Save block" disabled={saving || !title.trim() || !(minutes > 0)}>✓ Save</button>
      <button type="button" className="text-button" disabled={saving} onClick={close}>Cancel</button>
    </div>
    <div className="form-actions">
      <button type="button" className="text-button" aria-expanded={showTasks} disabled={saving} onClick={() => setShowTasks(!showTasks)}>Choose study task</button>
      {study && <button type="button" className="text-button" onClick={() => setStudy(undefined)}>Use as personal event</button>}
      <button type="button" className="text-button" disabled={saving} onClick={() => more({
        start: Number.isFinite(start) ? start : slot.start, end: end > start ? end : slot.end, title
      })}>Repeat or change event type</button>
    </div>
    {showTasks && <div className="form-actions" aria-label="Study tasks">
      {minutes < 15 || minutes > 360 ? <small>Choose a block of 15 minutes to 6 hours.</small> :
        recommendations.isLoading ? <small>Finding tasks…</small> :
        recommendations.isError ? <small>Study tasks are unavailable.</small> :
        !recommendations.data?.length ? <small>No study tasks suggested for this slot.</small> :
        recommendations.data.slice(0, 4).map(item => <button key={item.courseId + ':' + item.assessmentId} className="secondary"
          type="button" onClick={() => { setStudy(item); setTitle(item.title); setShowTasks(false); }}>{displayCourseCode(item.courseCode)} · {item.title}</button>)}
    </div>}
    {error && <p role="alert">{error}</p>}
  </form>;
}
