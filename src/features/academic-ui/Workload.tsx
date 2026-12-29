import { displayCourseCode } from '../../../shared/courseIdentity';
import { WorkspaceDateField } from './WorkspaceDateField';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { academicDeadlines, calendarDay } from '../../../shared/academicCalendar';
import { workloadCategory } from '../../../shared/studyWorkload';
import type { StudentContext, WorkloadInputs, WorkloadOutlook } from '../../../shared/types';
import { services } from '../../api';
import { monthDay } from './workspaceDates';
import type { Save } from './CommandCentre';

const labels = {
  reading: 'Reading',
  problems: 'Problem set',
  essay: 'Essay or report',
  project: 'Project',
  exam: 'Exam preparation',
  assignment: 'Assignment'
};
const units = {
  reading: 'Pages',
  problems: 'Problems',
  essay: 'Words',
  project: 'Milestones',
  exam: 'Topics',
  assignment: 'Parts'
};
type Item = WorkloadOutlook['items'][number];

const duration = (n: number) => {
  if (n < 60) return n + ' min';
  const hours = Math.floor(n / 60), remainder = n % 60;
  return remainder ? hours + ' hr ' + remainder + ' min' : hours + ' hr';
};

function friendlyOrigin(origin: string): string {
  switch (origin) {
    case 'student estimate': return 'Your estimate';
    case 'category default': return 'Typical estimate';
    case 'scope estimate': return 'Based on length';
    case 'reading pace': return 'Based on reading pace';
    case 'calibrated estimate': return 'Adapted from past reports';
    default: return origin;
  }
}

function explanation(item: Item) {
  if (item.status === 'short' || item.status === 'uncertain') {
    const context = item.cause === 'study limits or previously used time'
      ? ' Your study limits and existing work leave ' + duration(item.windowCapacity) + ' in this window.'
      : item.cause === 'no eligible study window'
        ? ' No open study hours are configured during this preparation window.'
        : item.cause === 'too few available minutes'
          ? ' Your calendar currently has ' + duration(item.windowCapacity) + ' available in this window.'
          : item.competing.length
            ? ' Overlaps with ' + item.competing.join(', ') + '.'
            : '';
    return (item.status === 'uncertain' ? 'At the middle estimate, ' : 'At the current estimate, ') +
      duration(item.missing) + ' still needs time by ' + monthDay(item.due) + '.' + context +
      (item.opens > item.due ? ' Review the preparation dates.' : ' Consider starting earlier or adjusting the scope.');
  }
  if (item.status === 'check-fit') return item.fitNote ?? 'Check whether the remaining work fits in useful sessions.';
  if (item.finishAtRisk) return 'Fits before the deadline, though some work may run past your preferred finish on ' + monthDay(item.finish) + '.';
  if (item.status === 'tight') return 'Fits within your study limits, with little extra room if work takes longer.';
  if (item.provisional) return 'Some of this preparation falls beyond your confirmed work roster.';
  if (item.status === 'provisional') return 'Based on a tentative deadline.';
  return 'Fits within your study limits.';
}

export function WorkloadSummary({ s, edit, openSettings }: {
  s: StudentContext;
  edit: (id: string) => void;
  openSettings?: () => void;
}) {
  const query = useQuery({
    queryKey: ['workload', s.semester.id, s.revision, s.today],
    queryFn: () => services.getWorkloadOutlook({})
  });
  if (query.isError) {
    return <p role="alert">Workload outlook unavailable. <button className="text-button" onClick={() => void query.refetch()}>Retry</button></p>;
  }
  if (!query.data) return <p className="quiet" role="status">Checking workload…</p>;

  const { items, undated, beyond, through } = query.data;
  if (!items.length && !undated && !beyond) return null;
  const nearThrough = calendarDay(s.today, 13);
  const nearItems = items.filter(item => item.due <= nearThrough);
  const code = (courseId: string) => displayCourseCode(s.courses.find(c => c.id === courseId)?.code);
  const label = (item: Item) => (code(item.courseId) ? code(item.courseId) + ' · ' : '') + item.title;
  const noStudyHoursYet = s.availability.length === 0 && !s.sessions.length &&
    items.length > 0 && items.every(i => i.cause === 'no eligible study window' || i.missing === 0);

  const totalRemaining = nearItems.reduce((sum, item) => sum + item.minutes, 0);
  const shortItems = nearItems.filter(i => i.missing > 0);
  const urgent = !noStudyHoursYet
    ? (shortItems[0]
      ?? nearItems.find(i => i.finishAtRisk || i.status === 'check-fit')
      ?? nearItems.find(i => i.status === 'tight'))
    : undefined;
  const upcoming = !noStudyHoursYet
    ? items.find(i => i.startBy && i.startBy <= calendarDay(s.today, 6) && i.due > calendarDay(s.today, 6))
    : undefined;
  const conditional = !noStudyHoursYet ? nearItems.find(i => i.status === 'provisional') : undefined;

  let badgeText = 'On track';
  let badgeTone: 'tone-ok' | 'tone-warn' | 'tone-accent' = 'tone-ok';
  let headline = nearItems.length ? 'Upcoming workload fits' : 'No deadlines in the next two weeks';

  if (noStudyHoursYet) {
    badgeText = 'Workload overview';
    badgeTone = 'tone-accent';
    if (nearItems.length) headline = `${nearItems.length} due in the next two weeks · about ${duration(totalRemaining)} estimated`;
  } else if (urgent) {
    badgeText = urgent.missing > 0 ? 'Needs time' : urgent.status === 'tight' ? 'Tight week' : 'Check fit';
    badgeTone = 'tone-warn';
    headline = label(urgent) + ' · due ' + monthDay(urgent.due);
  } else if (upcoming) {
    badgeText = 'Start soon';
    badgeTone = 'tone-accent';
    headline = 'Start this week · ' + label(upcoming);
  } else if (conditional) {
    badgeText = 'Provisional';
    badgeTone = 'tone-accent';
    headline = 'Outlook uses tentative dates';
  }

  return <section className="workspace-section workload-outlook" aria-label="Semester workload outlook">
    <div className="workload-header">
      <h2>{headline}</h2>
      <span className={'status-badge ' + badgeTone}>{badgeText}</span>
    </div>

    {noStudyHoursYet && (
      <p>
        Add your weekly study hours to check whether upcoming deadlines fit comfortably in your week.
        {openSettings && <> <button type="button" className="text-button" onClick={openSettings}>Set study hours</button></>}
      </p>
    )}

    {urgent && (
      <p>
        {explanation(urgent)}
        {shortItems.length > 1 && ` ${shortItems.length - 1} other ${shortItems.length === 2 ? 'assessment also needs' : 'assessments also need'} more time.`}
        {' '}<button type="button" className="text-button" onClick={() => edit(urgent.id)}>Adjust estimate</button>
      </p>
    )}

    {!urgent && upcoming && (
      <p>
        Start by {monthDay(upcoming.startBy!)} so later weeks stay manageable before {monthDay(upcoming.due)}.
        {' '}<button type="button" className="text-button" onClick={() => edit(upcoming.id)}>Adjust estimate</button>
      </p>
    )}

    {!urgent && !upcoming && conditional && (
      <p>
        {explanation(conditional)}
        {' '}<button type="button" className="text-button" onClick={() => edit(conditional.id)}>Adjust estimate</button>
      </p>
    )}

    {(undated > 0 || beyond > 0) && (
      <div className="workload-meta">
        {undated > 0 && <span>{undated} {undated === 1 ? 'assessment awaits' : 'assessments await'} a date</span>}
        {beyond > 0 && <span>{beyond} later {beyond === 1 ? 'deadline' : 'deadlines'} beyond {monthDay(through)}</span>}
      </div>
    )}

    {items.length > 0 && <details className="workspace-disclosure">
      <summary>See semester workload through {monthDay(through)}</summary>
      <div className="disclosure-body">
        {items.map(item => (
          <div className="session" key={item.id}>
            <div>
              <strong>{label(item)}</strong>
              <p>
                Due {monthDay(item.due)} · {duration(item.minutes)} left
                {item.low !== item.high && ` (${duration(item.low)}–${duration(item.high)})`}
                {' · '}{friendlyOrigin(item.origin)}
                {item.reserved > 0 && ` · ${duration(item.reserved)} reserved`}
              </p>
              {!noStudyHoursYet && <p>{explanation(item)} {item.status !== 'check-fit' && item.fitNote}</p>}
            </div>
            <button type="button" className="text-button" onClick={() => edit(item.id)}>Adjust</button>
          </div>
        ))}
      </div>
    </details>}
  </section>;
}

export function WorkloadEditor({ s, id, save, close }: { s: StudentContext; id: string; save: Save; close: () => void }) {
  const a = academicDeadlines(s).find(row => row.id === id)
    ?? (s.academicActivities ?? []).find(row => row.id === id && row.kind === 'assessment' && !row.aggregate && !row.optionalAssessment);
  const spec = a?.workload ?? {};
  const [source, setSource] = useState(spec.source ?? '');
  const normalizedSource = source.normalize('NFKC').trim().toLowerCase();
  const sourceRate = s.courses.find(c => c.id === a?.courseId)?.readingPaces?.find(p => p.source === normalizedSource)?.minutesPerPage;
  const [category, setCategory] = useState<WorkloadInputs['activity']>(spec.activity);
  const [revision] = useState(s.revision);
  const [pending, setPending] = useState(false);
  const query = useQuery({ queryKey: ['workload', s.semester.id, s.revision, s.today], queryFn: () => services.getWorkloadOutlook({}) });
  const estimate = query.data?.items.find(i => i.id === id);
  if (!a) return <p>This assessment is unavailable.</p>;
  const inferred = workloadCategory({ title: a.title, start: a.start, planningKind: 'planningKind' in a ? a.planningKind : undefined, workload: spec });
  const activeCategory = category ?? inferred;
  const dueDate = 'dueDate' in a && a.dueDate ? a.dueDate : undefined;

  return <form className="workflow" onSubmit={async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const numeric = (key: string) => form.get(key) ? Number(form.get(key)) : undefined;
    const sourceText = String(form.get('source') ?? '').trim() || undefined;
    const paceValue = numeric('pace');
    const activity = category ?? (sourceText || paceValue !== undefined ? 'reading' : undefined);
    const workload: WorkloadInputs = {
      activity,
      complexity: (form.get('complexity') || undefined) as WorkloadInputs['complexity'],
      quantity: numeric('quantity'),
      source: sourceText,
      minutesPerPage: paceValue,
      releaseDate: String(form.get('release') ?? '') || undefined,
      finishDaysEarly: numeric('finish'),
      pacing: form.get('pacing') as WorkloadInputs['pacing'],
      useHistory: form.has('history')
    };
    setPending(true);
    try {
      await save(() => services.saveWorkload({
        assessmentId: id,
        sourceRevision: revision,
        workload,
        remainingMinutes: form.has('clearCorrection') ? null : numeric('remaining'),
        estimatedStudyMinutes: numeric('estimate') ?? null
      }), 'Workload updated.');
      close();
    } catch {} finally { setPending(false); }
  }}>
    <div className="form-context">
      <strong>{a.title}</strong>
      {estimate ? <p>
        {duration(estimate.minutes)} remaining · {friendlyOrigin(estimate.origin)}.
        {estimate.low !== estimate.high && ` Range: ${duration(estimate.low)} to ${duration(estimate.high)}.`}
        {estimate.samples > 0 && ` Based on ${estimate.samples} comparable reports.`}
        {estimate.pace && ` About ${estimate.pace} min per page.`}
        {estimate.origin === 'student estimate' && estimate.samples >= 2 && estimate.learned > estimate.estimate * 1.3 &&
          ` Comparable work suggests about ${duration(estimate.learned)}.`}
      </p>
        : !dueDate ? <p>Add a deadline in Courses to include this item in the workload forecast.</p>
        : a.remainingCorrection ? <p>Manual remaining time active: {duration(a.remainingCorrection.minutes)}.</p> : null}
    </div>
    <label>Your total estimate (minutes)
      <input name="estimate" type="number" min={0} max={10080} placeholder="Use automatic estimate" defaultValue={a.estimatedStudyMinutes}/>
    </label>
    <div className="form-grid">
      <label>Kind of work
        <select value={category ?? ''} onChange={e => setCategory((e.target.value || undefined) as typeof category)}>
          <option value="">Automatic ({labels[inferred]})</option>
          {Object.entries(labels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
      <label key={activeCategory}>{units[activeCategory]} (optional)
        <input name="quantity" type="number" min={1} max={100000} defaultValue={activeCategory === inferred && (!category || category === spec.activity) ? spec.quantity : undefined}/>
      </label>
    </div>
    {activeCategory === 'reading' && <div className="form-grid">
      <label>Reading source
        <input name="source" maxLength={120} value={source} onChange={e => setSource(e.target.value)} list="reading-sources"/>
      </label>
      <datalist id="reading-sources">
        {[...new Set(academicDeadlines(s).filter(row => row.courseId === a.courseId).map(row => row.workload?.source).filter(Boolean))].map(name => <option key={name} value={name}/>)}
      </datalist>
      <label>Starting minutes per page
        <input key={normalizedSource + ':' + (sourceRate ?? 'default')} type="number" name="pace" step=".1" min=".1" max={120} placeholder="4" defaultValue={sourceRate ?? spec.minutesPerPage}/>
      </label>
    </div>}
    <details className="workspace-disclosure">
      <summary>Pacing, difficulty &amp; remaining time</summary>
      <div className="disclosure-body">
        {activeCategory !== 'reading' && <label>Difficulty
          <select name="complexity" defaultValue={spec.complexity ?? 'standard'}>
            <option value="light">Familiar or straightforward</option>
            <option value="standard">Typical</option>
            <option value="demanding">Unfamiliar or demanding</option>
          </select>
        </label>}
        <label>Set exact minutes still needed
          <input name="remaining" type="number" min={1} max={10080} placeholder="Keep current remaining estimate"/>
        </label>
        {a.remainingCorrection && (
          <label><input type="checkbox" name="clearCorrection"/>Reset to total estimate and study reports</label>
        )}
        <div className="form-grid">
          <label>Earliest start date
            <WorkspaceDateField type="date" name="release" min={s.semester.start} max={dueDate ?? s.semester.end} defaultValue={spec.releaseDate}/>
          </label>
          <label>Finish early buffer (days)
            <input type="number" name="finish" min={0} max={90} defaultValue={spec.finishDaysEarly}/>
          </label>
        </div>
        <label>How to spread the work
          <select name="pacing" defaultValue={spec.pacing ?? 'even'}>
            <option value="even">Spread evenly</option>
            <option value="early">Start ahead of time</option>
            <option value="late">Closer to the deadline</option>
          </select>
        </label>
        <label><input type="checkbox" name="history" defaultChecked={spec.useHistory !== false}/>Adapt estimate using comparable study reports</label>
      </div>
    </details>
    <div className="form-actions">
      <button disabled={pending}>Save workload</button>
      <button type="button" className="secondary" onClick={close}>Cancel</button>
    </div>
  </form>;
}
