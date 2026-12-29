import { clockLabel, dateRange, longDate } from './workspaceDates';
import { localParts } from '../../../shared/calendarTime';
import { calendarDay } from '../../../shared/academicCalendar';
import { useState } from 'react';
import type { CalendarImportPreview, CalendarImportSelection } from '../../../shared/integrations';
import type { TimetableExtraction } from '../../../shared/timetable';
import { services } from '../../api';
import type { EditorProps } from './Editors';
import { ConnectedSources } from './ConnectedSources';
import { WorkspaceDialog } from './WorkspaceDialog';

const message = (error: unknown) => error instanceof Error
  ? error.message.replace(/^[A-Z_]+:\s*/, '')
  : 'Could not read the calendar. Try again.';

function fileBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('This file could not be opened.'));
    reader.readAsDataURL(file);
  });
}

export function TimetableFeed({ disabled, onRead }: { disabled?: boolean; onRead: (data: TimetableExtraction) => void }) {
  const [url, setUrl] = useState('');
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState('');

  async function review() {
    if (reading || disabled || !url.trim()) return;
    setReading(true);
    setNotice('');
    try {
      const data = await services.extractTimetableFeed({ url });
      setUrl('');
      onRead(data);
      setNotice(data.meetings.length ? 'Class meetings are ready to review.' : 'No class meetings found for this semester.');
    } catch (error) {
      setNotice(message(error));
    } finally {
      setReading(false);
    }
  }

  return <details className="workspace-disclosure">
    <summary>Use a class schedule link</summary>
    <div className="edit-form disclosure-body">
      <label>Calendar feed link
        <input inputMode="url" autoComplete="off" spellCheck={false} value={url}
          placeholder="https:// or webcal://" maxLength={4000} onChange={event => setUrl(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void review(); } }}/>
      </label>
      <div className="form-actions">
        <button type="button" className="secondary" disabled={reading || disabled || !url.trim()} onClick={() => void review()}>
          {reading ? 'Reading link…' : 'Review class meetings'}
        </button>
        {notice && <small role="status">{notice}</small>}
      </div>
    </div>
  </details>;
}

export function CalendarIntegration({ editor, openTimetable, busy }: { editor: EditorProps; openTimetable?: () => void; busy: boolean }) {
  const { s, save } = editor;
  const [file, setFile] = useState<File>();
  const [reading, setReading] = useState(false);
  const [status, setStatus] = useState('');
  const [preview, setPreview] = useState<CalendarImportPreview>();
  const [picked, setPicked] = useState<string[]>([]);
  const [mode, setMode] = useState<CalendarImportSelection['mode']>('display');
  const stale = !!preview && (preview.sourceRevision !== s.revision || preview.semesterId !== s.semester.id);
  const eligible = preview?.events.filter(event => event.status !== 'saved') ?? [];
  const eventTime = (stamp: string) => localParts(Date.parse(stamp), s.profile.timezone);
  const groups = [
    { status: 'add', title: 'New events' },
    { status: 'changed', title: 'Changed at the source' },
    { status: 'saved', title: 'Already saved' }
  ] as const;

  function showPreview(data: CalendarImportPreview) {
    setStatus('');
    setPreview(data);
    setMode('display');
    setPicked(data.events.filter(event => event.status === 'add').map(event => event.id));
  }

  async function read() {
    setReading(true);
    setPreview(undefined);
    setStatus('');
    try {
      if (!file || !/\.ics$/i.test(file.name) || !file.size || file.size > 8_000_000) {
        throw new Error('Choose an .ics file under 8 MB.');
      }
      const data = await services.previewCalendarImport({ filename: file.name, base64: await fileBase64(file) });
      showPreview(data);
    } catch (error) {
      setStatus(message(error));
    } finally {
      setReading(false);
    }
  }

  async function apply() {
    if (!preview || !picked.length || stale) return;
    setStatus('');
    try {
      let result: { saved: number; skipped: number } | undefined;
      await save(async () => {
        result = await services.confirmCalendarImport({
          previewId: preview.id, semesterId: preview.semesterId, sourceRevision: preview.sourceRevision, eventIds: picked, mode
        });
      }, () => `${result?.saved ?? 0} calendar events saved.`);
      setStatus(`${result?.saved ?? 0} saved${result?.skipped ? ` · ${result.skipped} kept out to preserve edits, term dates, or availability` : ''}.`);
      setPreview(undefined);
      setPicked([]);
    } catch (error) {
      setStatus(message(error));
    }
  }

  return <section className="workspace-section calendar-connections" aria-label="Calendar and mail sources">
      <ConnectedSources editor={editor} busy={busy || reading} onCalendar={showPreview}
        openTimetable={openTimetable} calendarFile={disabled =>
          <form className="connection-import" onSubmit={event => { event.preventDefault(); if (!disabled) void read(); }}>
            <label>Calendar file
              <input type="file" accept=".ics,text/calendar" disabled={disabled} onChange={event => {
                setFile(event.target.files?.[0]); setPreview(undefined); setStatus('');
              }}/>
            </label>
            <small>Choose an .ics file to import once.</small>
            <div className="form-actions">
              <button type="submit" className="secondary" disabled={disabled || !file}>
                {reading ? 'Reading calendar…' : 'Review events'}
              </button>
            </div>
          </form>
        }/>
      {status && <p role="status">{status}</p>}
      {preview && <WorkspaceDialog title="Calendar import review" close={() => { if (!busy) setPreview(undefined); }}>
        <p><strong>{preview.sourceName}</strong> · {picked.length} selected</p>
        {preview.warnings.length > 0 && <div role="status">
          <strong>Needs attention</strong>
          <ul>{preview.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
        </div>}
        {stale && <p role="status">The semester changed. Review the source again before saving.</p>}
        {!preview.events.length ? <p>No events overlap this semester.</p> : <>
          {groups.map(group => {
            const events = preview.events.filter(event => event.status === group.status);
            if (!events.length) return null;
            const ids = new Set(events.map(event => event.id));
            const allSelected = events.every(event => picked.includes(event.id));
            return <details key={group.status} className="workspace-disclosure">
              <summary>{group.title} · {events.length}{group.status !== 'saved' && ` · ${picked.filter(id => ids.has(id)).length} selected`}</summary>
              {group.status !== 'saved' && <button type="button" className="text-button" disabled={busy || stale}
                onClick={() => setPicked(previous => allSelected ? previous.filter(id => !ids.has(id)) : [...new Set([...previous, ...ids])])}>
                {allSelected ? 'Clear group' : 'Select group'}
              </button>}
              <ul className="calendar-import-events">
              {events.map(event => <li key={event.id}>
              <label className="planning-toggle-card">
                {event.status !== 'saved' && <input type="checkbox" checked={picked.includes(event.id)} disabled={stale || busy}
                  onChange={change => setPicked(previous => change.target.checked ? [...previous, event.id] : previous.filter(id => id !== event.id))}/>
                }
                <span><strong>{event.title}</strong><small>
                  {event.allDay ? dateRange(eventTime(event.start).date, calendarDay(eventTime(event.end).date, -1)) : longDate(eventTime(event.start).date)}
                  {event.allDay ? ' · All day' : ` · ${clockLabel(eventTime(event.start).minutes)}–${eventTime(event.start).date !== eventTime(event.end).date ? longDate(eventTime(event.end).date) + ' · ' : ''}${clockLabel(eventTime(event.end).minutes)}`}
                  {event.location && ` · ${event.location}`}
                </small></span>
              </label>
              </li>)}
              </ul>
            </details>;
          })}
          {eligible.length > 0 && <div className="edit-form">
            <label>Use selected events for
              <select value={mode} disabled={busy} onChange={event => setMode(event.target.value === 'busy' ? 'busy' : 'display')}>
                <option value="display">Calendar display only</option><option value="busy">Protect busy time in my study plan</option>
              </select>
            </label>
            <button type="button" disabled={busy || stale || !picked.length} onClick={() => void apply()}>Save selected events</button>
          </div>}
        </>}
        {status && <p role="status">{status}</p>}
      </WorkspaceDialog>}
  </section>;
}
