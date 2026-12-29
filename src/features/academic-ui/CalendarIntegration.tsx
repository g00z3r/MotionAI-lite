import { clockLabel, dateRange, longDate } from './workspaceDates';
import { localParts } from '../../../shared/calendarTime';
import { calendarDay } from '../../../shared/academicCalendar';
import { useEffect, useRef, useState } from 'react';
import type { CalendarImportPreview, CalendarImportSelection } from '../../../shared/integrations';
import type { TimetableExtraction } from '../../../shared/timetable';
import { services } from '../../api';
import type { EditorProps } from './Editors';
import { ConnectedSources } from './ConnectedSources';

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
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const stale = !!preview && (preview.sourceRevision !== s.revision || preview.semesterId !== s.semester.id);
  const eligible = preview?.events.filter(event => event.status !== 'saved') ?? [];
  const eventTime = (stamp: string) => localParts(Date.parse(stamp), s.profile.timezone);

  useEffect(() => {
    if (preview) reviewHeading.current?.focus();
  }, [preview]);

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
      {preview && <section className="connection-section calendar-integration" aria-label="Calendar import review">
        <h2 ref={reviewHeading} tabIndex={-1}>{preview.sourceName}</h2>
        {preview.warnings.map(warning => <p key={warning}>{warning}</p>)}
        {stale && <p role="status">The semester changed. Review the source again before saving.</p>}
        {!preview.events.length ? <p>No events overlap this semester.</p> : <>
          <div className="form-actions">
            <p>{preview.events.length} events · {picked.length} selected</p>
            {eligible.length > 0 && <button type="button" className="text-button" onClick={() =>
              setPicked(picked.length === eligible.length ? [] : eligible.map(event => event.id))}>
              {picked.length === eligible.length ? 'Clear selection' : 'Select all changes'}
            </button>}
          </div>
          <ul className="calendar-import-events">
            {preview.events.map(event => <li key={event.id}>
              <label className="planning-toggle-card">
                <input type="checkbox" checked={picked.includes(event.id)} disabled={event.status === 'saved' || stale || busy}
                  onChange={change => setPicked(previous => change.target.checked ? [...previous, event.id] : previous.filter(id => id !== event.id))}/>
                <span><strong>{event.title}</strong><small>
                  {event.allDay ? dateRange(eventTime(event.start).date, calendarDay(eventTime(event.end).date, -1)) : longDate(eventTime(event.start).date)}
                  {event.allDay ? ' · All day' : ` · ${clockLabel(eventTime(event.start).minutes)}–${eventTime(event.start).date !== eventTime(event.end).date ? longDate(eventTime(event.end).date) + ' · ' : ''}${clockLabel(eventTime(event.end).minutes)}`}
                  {event.location && ` · ${event.location}`}
                  {event.status === 'saved' ? ' · Already saved' : event.status === 'changed' ? ' · Changed at source' : ''}
                </small></span>
              </label>
            </li>)}
          </ul>
          {eligible.length > 0 && <div className="edit-form">
            <label>Use selected events for
              <select value={mode} disabled={busy} onChange={event => setMode(event.target.value === 'busy' ? 'busy' : 'display')}>
                <option value="display">Calendar display only</option><option value="busy">Protect busy time in my study plan</option>
              </select>
            </label>
            <button type="button" disabled={busy || stale || !picked.length} onClick={() => void apply()}>Save selected events</button>
          </div>}
        </>}
        <div className="form-actions">
          <button type="button" className="text-button" onClick={() => setPreview(undefined)}>Close review</button>
        </div>
      </section>}
  </section>;
}
