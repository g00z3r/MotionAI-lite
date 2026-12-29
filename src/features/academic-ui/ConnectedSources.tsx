import { displayCourseCode } from '../../../shared/courseIdentity';
import { dateTime } from './workspaceDates';
import { WorkspaceDateField } from './WorkspaceDateField';
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  connectedLabels, oauthProviders, type CalendarImportPreview, type ConnectedSource, type MailReview, type OAuthProvider
} from '../../../shared/integrations';
import { services } from '../../api';
import type { EditorProps } from './Editors';
import { calendarDay } from '../../../shared/academicCalendar';
import { motionDesktop } from './desktop';

const isMailProvider = (provider: ConnectedSource['provider']) => provider === 'gmail' || provider === 'outlook-mail';
const errorText = (error: unknown) => error instanceof Error
  ? error.message.replace(/^[A-Z_]+:\s*/, '')
  : 'Could not update the connection.';

function SelectedEmailForm({ editor, busy }: { editor: EditorProps; busy: boolean }) {
  const { s, save } = editor;
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const end = s.today < s.semester.end ? s.today : s.semester.end;
  const defaultDate = end >= s.semester.start ? end : s.semester.start;

  return <details className="workspace-disclosure">
    <summary>Save a selected class email</summary>
    <form className="disclosure-body edit-form" onSubmit={async event => {
      event.preventDefault();
      if (pending || busy) return;
      const form = event.currentTarget;
      const data = new FormData(form);
      const field = (name: string) => String(data.get(name) ?? '').trim();
      setPending(true); setNotice('');
      let saved = false;
      try {
        await save(async () => {
          const result = await services.saveSelectedClassEmail({
            provider: field('provider') === 'gmail' ? 'gmail' : 'outlook-mail',
            revision: s.revision, courseId: field('course') || undefined,
            subject: field('subject'), receivedDate: field('received'), excerpt: field('excerpt') || undefined,
            link: field('source-link') || undefined
          });
          saved = result.saved;
        }, () => saved ? 'Added to class updates.' : 'This email is already saved.');
        setNotice(saved ? 'Added to class updates.' : 'This email is already saved.');
        if (saved) form.reset();
      } catch (error) { setNotice(errorText(error)); }
      finally { setPending(false); }
    }}>
      <div className="form-grid">
        <label>Mailbox <select name="provider"><option value="gmail">Gmail</option><option value="outlook-mail">Outlook Mail</option></select></label>
        <label>Received <WorkspaceDateField name="received" type="date" required defaultValue={defaultDate} min={calendarDay(s.semester.start, -7)} max={s.semester.end}/></label>
      </div>
      <label>Course
        <select name="course">
          <option value="">General class update</option>
          {s.courses.map(course => <option key={course.id} value={course.id}>{displayCourseCode(course.code, course.name)} · {course.name}</option>)}
        </select>
      </label>
      <label>Subject <input name="subject" maxLength={200} required/></label>
      <label>Excerpt or note <textarea name="excerpt" rows={3} maxLength={420}/></label>
      <label>Link to email <input name="source-link" type="url" maxLength={1800}/></label>
      <button type="submit" className="secondary" disabled={pending || busy}>Save to class updates</button>
      {notice && <p role="status">{notice}</p>}
    </form>
  </details>;
}

interface CardProps {
  source: ConnectedSource;
  editor: EditorProps;
  disabled: boolean;
  act: (work: () => Promise<unknown>) => Promise<void>;
  reconnect: (provider: OAuthProvider, id: string) => void;
  review: (source: ConnectedSource) => void;
}

function ConnectionCard({ source, editor, disabled, act, reconnect, review }: CardProps) {
  const [targets, setTargets] = useState(source.targets);
  const [courseIds, setCourseIds] = useState(source.courseIds);
  const [senders, setSenders] = useState(source.senders.join(', '));
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const settings = { id: source.id, targets, courseIds, senders: senders.split(/[,\s]+/).filter(Boolean).slice(0, 12), paused: source.paused };
  const mail = isMailProvider(source.provider);
  const canSync = source.provider === 'calendar-feed' || source.targets.length > 0 || source.courseIds.length > 0 || source.senders.length > 0;
  return <section className="connection-source" aria-label={connectedLabels[source.provider]}>
    <div className="connection-source-heading">
      <h3>{connectedLabels[source.provider]} · {source.name}</h3>
      <small>{source.paused ? 'Paused' : source.state === 'reconnect' ? 'Sign in again'
        : source.state === 'unavailable' ? 'Temporarily unavailable'
        : source.state === 'setup' ? 'Finish setup' : source.pending ? `${source.pending} ready to review`
        : source.lastChecked ? 'Up to date' : 'Waiting for first check'}
        {source.lastChecked && ` · Last successful check ${dateTime(source.lastChecked, editor.s.profile.timezone)}`}</small>
    </div>
    {source.warning && <p role="status">{source.warning}</p>}
    {source.provider !== 'calendar-feed' && <details className="workspace-disclosure" open={source.state === 'setup' || undefined}>
      <summary>{mail ? 'Class email filters' : 'Selected calendars'}</summary>
      <div className="disclosure-body edit-form">
        {mail ? <>
          {editor.s.courses.map(course => <label className="planning-toggle-card" key={course.id}>
            <input type="checkbox" checked={courseIds.includes(course.id)} onChange={event => setCourseIds(previous =>
              event.target.checked ? [...previous, course.id] : previous.filter(id => id !== course.id))}/>
            <span>{displayCourseCode(course.code, course.name)} · {course.name}</span>
          </label>)}
          <label>Class senders
            <input value={senders} onChange={event => setSenders(event.target.value)} placeholder="instructor@school.edu" maxLength={1800}/>
          </label>
        </> : source.options.map(option => <label className="planning-toggle-card" key={option.id}>
          <input type="checkbox" checked={targets.includes(option.id)} onChange={event => setTargets(previous =>
            event.target.checked ? [...previous, option.id] : previous.filter(id => id !== option.id))}/>
          <span>{option.name}</span>
        </label>)}
        <button type="button" className="secondary" disabled={disabled} onClick={() => void act(() => services.configureConnection(settings))}>
          Save selection
        </button>
      </div>
    </details>}
    <div className="form-actions">
      {source.state === 'reconnect' && source.provider !== 'calendar-feed' ? <button type="button" className="secondary" disabled={disabled}
        onClick={() => { if (source.provider !== 'calendar-feed') reconnect(source.provider, source.id); }}>Reconnect</button> :
        <button type="button" className="secondary" disabled={disabled || !canSync || source.paused} onClick={() => void act(() => services.syncConnection({ id: source.id }))}>
          Sync now
        </button>}
      <button type="button" className="secondary" disabled={disabled || !source.pending} onClick={() => review(source)}>Review changes</button>
      <button type="button" className="text-button" disabled={disabled} onClick={() => void act(() => services.configureConnection({
        id: source.id, targets: source.targets, courseIds: source.courseIds, senders: source.senders, paused: !source.paused
      }))}>{source.paused ? 'Resume' : 'Pause'}</button>
      <button type="button" className="text-button" disabled={disabled} onClick={() => setConfirmDisconnect(!confirmDisconnect)}>Disconnect</button>
    </div>
    {confirmDisconnect && <div className="form-actions">
      <p>Stop syncing this source? Events and updates you approved will stay in the semester.</p>
      <button type="button" disabled={disabled} onClick={() => void act(() => services.disconnectConnection({ id: source.id }))}>Disconnect source</button>
      <button type="button" className="secondary" onClick={() => setConfirmDisconnect(false)}>Cancel</button>
    </div>}
  </section>;
}

export function ConnectedSources({ editor, busy, onCalendar, calendarFile, openTimetable }: {
  editor: EditorProps; busy: boolean; onCalendar: (preview: CalendarImportPreview) => void;
  calendarFile: (disabled: boolean) => ReactNode; openTimetable?: () => void;
}) {
  const [feed, setFeed] = useState('');
  const [notice, setNotice] = useState('');
  const [feedNotice, setFeedNotice] = useState('');
  const [pending, setPending] = useState(false);
  const [mail, setMail] = useState<MailReview>();
  const [selected, setSelected] = useState<string[]>([]);
  const snapshot = useQuery({
    queryKey: ['connections', editor.s.semester.id], queryFn: () => services.listConnections({}),
    refetchInterval: 10_000, retry: false
  });
  const disabled = pending || busy;

  async function act(work: () => Promise<unknown>, report = setNotice) {
    setPending(true); report('');
    try { await work(); await snapshot.refetch(); }
    catch (error) { report(errorText(error)); }
    finally { setPending(false); }
  }

  function openConsent(next: OAuthProvider, id?: string) {
    const consentMessage = next.startsWith('outlook')
      ? 'Finish sign-in in your browser. If your school requires administrator approval, use a calendar file or add a class email below.'
      : 'Finish sign-in in your browser. Your account will appear here.';
    const desktop = motionDesktop;
    if (desktop) {
      void act(async () => {
        const connection = await services.connectOAuth({ provider: next, replaceId: id });
        await desktop.openConsent(connection.url);
        setNotice(consentMessage);
      });
      return;
    }
    const tab = window.open('about:blank', '_blank');
    if (!tab) { setNotice('Allow Motion to open the provider’s sign-in tab, then try again.'); return; }
    tab.opener = null;
    void act(async () => {
      try {
        const connection = await services.connectOAuth({ provider: next, replaceId: id });
        tab.location.href = connection.url;
        setNotice(consentMessage);
      } catch (error) { tab.close(); throw error; }
    });
  }

  function review(source: ConnectedSource) {
    void act(async () => {
      if (isMailProvider(source.provider)) {
        const data = await services.reviewConnectedMail({ id: source.id });
        setMail(data);
        setSelected(data.updates.map(item => item.id));
      } else {
        setMail(undefined);
        onCalendar(await services.reviewConnectedCalendar({ id: source.id }));
      }
    });
  }

  return <>
    <section aria-labelledby="connection-accounts-heading">
      <div className="section-heading"><h2 id="connection-accounts-heading">Calendar and mail accounts</h2></div>
      <ul className="connection-providers">
        {oauthProviders.map(provider => {
          const configured = snapshot.data?.configured.includes(provider);
          return <li key={provider} className="connection-provider">
            <div className="connection-provider-name">
              <span className={isMailProvider(provider) ? 'mail-symbol' : 'semester-mark'} aria-hidden="true"/>
              <strong>{connectedLabels[provider]}</strong>
            </div>
            {configured
              ? <button type="button" className="secondary" aria-label={`Connect ${connectedLabels[provider]}`}
                disabled={disabled} onClick={() => openConsent(provider)}>Connect</button>
              : <small>{snapshot.isPending ? 'Checking availability…' : snapshot.error ? 'Status unavailable' : 'App registration required'}</small>}
          </li>;
        })}
      </ul>
      {snapshot.data?.sources.map(source => <ConnectionCard key={JSON.stringify([source.id, source.targets, source.courseIds, source.senders])}
        source={source} editor={editor} disabled={disabled} act={act} reconnect={openConsent} review={review}/>)}
      {(notice || snapshot.error) && <p role="status">{notice || errorText(snapshot.error)}</p>}
    </section>
    <section className="connection-section" aria-labelledby="connection-import-heading">
      <div className="section-heading">
        <h2 id="connection-import-heading">Calendar files and links</h2>
        {openTimetable && <button type="button" className="text-button" onClick={openTimetable}>Import class schedule</button>}
      </div>
      <div className="connection-imports">
        {calendarFile(disabled)}
        <form className="connection-import" onSubmit={event => {
          event.preventDefault();
          if (!disabled && feed.trim()) void act(async () => {
            onCalendar(await services.previewCalendarImport({ url: feed.trim() }));
          }, setFeedNotice);
        }}>
          <label>Calendar feed link
            <input inputMode="url" autoComplete="off" spellCheck={false} placeholder="https:// or webcal://" value={feed}
              disabled={disabled} maxLength={4000} onChange={event => setFeed(event.target.value)}/>
          </label>
          <small>Review once, or subscribe for periodic checks while Motion is open.</small>
          <div className="form-actions">
            <button type="submit" className="secondary" disabled={disabled || !feed.trim()}>Review link once</button>
            <button type="button" className="secondary" disabled={disabled || !feed.trim()} onClick={() => void act(async () => {
              await services.connectCalendarFeed({ url: feed.trim() });
              setFeed('');
              setFeedNotice('Feed connected. Manage it above with your accounts.');
            }, setFeedNotice)}>Subscribe</button>
          </div>
          {feedNotice && <p role="status">{feedNotice}</p>}
        </form>
      </div>
      <p className="quiet">Apple Calendar and other calendars can use an exported .ics file or an allowed feed link. Anyone with a public iCloud link can read that calendar.</p>
    </section>
    <section className="connection-section" aria-label="Manual class email">
      <SelectedEmailForm editor={editor} busy={disabled}/>
    </section>
    {mail && <section className="connection-section calendar-integration" aria-label="Inbox import review">
      <h3>Review class email</h3>
      {mail.updates.length ? <ul className="calendar-import-events">{mail.updates.map(update => <li key={update.id}>
        <label className="planning-toggle-card">
          <input type="checkbox" checked={selected.includes(update.id)} onChange={event => setSelected(previous => event.target.checked
            ? [...previous, update.id] : previous.filter(id => id !== update.id))}/>
          <span><strong>{update.title}</strong><small>{update.excerpt}</small></span>
        </label>
        {update.link && <a href={update.link} target="_blank" rel="noopener noreferrer">Open email</a>}
      </li>)}</ul> : <p>No new matching mail.</p>}
      <div className="form-actions">
        <button type="button" disabled={disabled || !selected.length} onClick={() => void act(async () => {
          await editor.save(() => services.confirmConnectedMail({
            connectionId: mail.connectionId, revision: mail.revision, updateIds: selected
          }), 'Class email added to updates.');
          setMail(undefined); setSelected([]);
        })}>Save selected updates</button>
        <button type="button" className="text-button" onClick={() => setMail(undefined)}>Close review</button>
      </div>
    </section>}
  </>;
}
