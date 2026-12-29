import { displayCourseCode } from '../../../shared/courseIdentity';
import { WorkspaceDateField } from './WorkspaceDateField';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { academicDeadlines, calendarDay } from '../../../shared/academicCalendar';
import { workloadCategory, type WorkloadCategory } from '../../../shared/studyWorkload';
import type { StudentContext, WorkloadInputs, WorkloadOutlook } from '../../../shared/types';
import { services } from '../../api';
import { monthDay } from './workspaceDates';
import type { Save } from './CommandCentre';

const labels: Record<WorkloadCategory, string> = {
  reading: 'Reading',
  problems: 'Problem set',
  essay: 'Essay or report',
  project: 'Project',
  exam: 'Exam prep',
  assignment: 'Assignment'
};
const units: Record<WorkloadCategory, string> = {
  reading: 'Pages',
  problems: 'Problems',
  essay: 'Words',
  project: 'Milestones',
  exam: 'Topics',
  assignment: 'Parts'
};
const unitRates: Record<WorkloadCategory, number> = {
  reading: 4,
  problems: 15,
  essay: 0.3,
  project: 90,
  exam: 25,
  assignment: 30
};

type SizeId = 'small' | 'medium' | 'large' | 'major';
interface SizeOption {
  id: SizeId;
  label: string;
  hint: string;
  quantity: number;
}
const sizeChoices: Record<WorkloadCategory, readonly SizeOption[]> = {
  reading: [
    { id: 'small', label: 'Short', hint: '~10–15 pages', quantity: 12 },
    { id: 'medium', label: 'Standard', hint: '~25–35 pages', quantity: 28 },
    { id: 'large', label: 'Long', hint: '~50–65 pages', quantity: 55 },
    { id: 'major', label: 'Heavy', hint: '~90+ pages', quantity: 95 }
  ],
  problems: [
    { id: 'small', label: 'Quick', hint: '~3–5 problems', quantity: 4 },
    { id: 'medium', label: 'Regular', hint: '~6–10 problems', quantity: 8 },
    { id: 'large', label: 'Long', hint: '~12–16 problems', quantity: 14 },
    { id: 'major', label: 'Major', hint: '~20+ problems', quantity: 22 }
  ],
  essay: [
    { id: 'small', label: 'Short response', hint: '~400–600 words', quantity: 500 },
    { id: 'medium', label: 'Standard paper', hint: '~1,000–1,500 words', quantity: 1250 },
    { id: 'large', label: 'Long paper', hint: '~2,000–3,000 words', quantity: 2500 },
    { id: 'major', label: 'Major research', hint: '~4,000+ words', quantity: 4200 }
  ],
  project: [
    { id: 'small', label: 'Small', hint: '1–2 stages', quantity: 2 },
    { id: 'medium', label: 'Standard', hint: '3–4 stages', quantity: 4 },
    { id: 'large', label: 'Substantial', hint: '5–7 stages', quantity: 6 },
    { id: 'major', label: 'Major / capstone', hint: '8+ stages', quantity: 10 }
  ],
  exam: [
    { id: 'small', label: 'Quiz', hint: '1–2 weeks of material', quantity: 3 },
    { id: 'medium', label: 'Unit test', hint: 'Several chapters', quantity: 6 },
    { id: 'large', label: 'Midterm', hint: 'Half-term coverage', quantity: 10 },
    { id: 'major', label: 'Cumulative final', hint: 'Full-term coverage', quantity: 16 }
  ],
  assignment: [
    { id: 'small', label: 'Light', hint: 'Quick check-in or worksheet', quantity: 2 },
    { id: 'medium', label: 'Standard', hint: 'Typical course assignment', quantity: 4 },
    { id: 'large', label: 'In-depth', hint: 'Multi-part deliverable', quantity: 7 },
    { id: 'major', label: 'Major', hint: 'Heavy term deliverable', quantity: 12 }
  ]
};

type ProgressStage = 'keep' | '0' | '25' | '50' | '75';

function inferSize(category: WorkloadCategory, quantity?: number): SizeId {
  const options = sizeChoices[category];
  if (!quantity) return 'medium';
  let best = options[1];
  let bestDiff = Math.abs(quantity - best.quantity);
  for (const option of options) {
    const diff = Math.abs(quantity - option.quantity);
    if (diff < bestDiff) {
      best = option;
      bestDiff = diff;
    }
  }
  return best.id;
}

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
    case 'scope estimate': return 'From your workload answers';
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
        {' '}<button type="button" className="text-button" onClick={() => edit(urgent.id)}>Review workload</button>
      </p>
    )}

    {!urgent && upcoming && (
      <p>
        Start by {monthDay(upcoming.startBy!)} so later weeks stay manageable before {monthDay(upcoming.due)}.
        {' '}<button type="button" className="text-button" onClick={() => edit(upcoming.id)}>Review workload</button>
      </p>
    )}

    {!urgent && !upcoming && conditional && (
      <p>
        {explanation(conditional)}
        {' '}<button type="button" className="text-button" onClick={() => edit(conditional.id)}>Review workload</button>
      </p>
    )}

    {(undated > 0 || beyond > 0) && (
      <div className="workload-meta">
        {undated > 0 && <span>{undated} {undated === 1 ? 'assessment awaits' : 'assessments await'} a date</span>}
        {beyond > 0 && <span>{beyond} later {beyond === 1 ? 'deadline' : 'deadlines'} beyond {monthDay(through)}</span>}
      </div>
    )}

    {nearItems.length > 0 && <details className="workspace-disclosure">
      <summary>See workload through {monthDay(nearThrough < through ? nearThrough : through)}</summary>
      <div className="disclosure-body">
        {nearItems.map(item => (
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
  const inferred = a ? workloadCategory({ title: a.title, start: a.start, planningKind: 'planningKind' in a ? a.planningKind : undefined, workload: spec }) : 'assignment';
  const [category, setCategory] = useState<WorkloadCategory>(spec.activity ?? inferred);
  const [size, setSize] = useState<SizeId>(() => inferSize(spec.activity ?? inferred, spec.quantity));
  const [exactQuantity, setExactQuantity] = useState<string>(spec.quantity ? String(spec.quantity) : '');
  const [complexity, setComplexity] = useState<NonNullable<WorkloadInputs['complexity']>>(spec.complexity ?? 'standard');
  const [progressStage, setProgressStage] = useState<ProgressStage>(a?.remainingCorrection ? 'keep' : '0');
  const [pacing, setPacing] = useState<NonNullable<WorkloadInputs['pacing']>>(spec.pacing ?? 'even');
  const [finishDaysEarly, setFinishDaysEarly] = useState<number>(spec.finishDaysEarly ?? 0);
  const [source, setSource] = useState(spec.source ?? '');
  const [releaseDate, setReleaseDate] = useState(spec.releaseDate ?? '');
  const [useHistory, setUseHistory] = useState(spec.useHistory !== false);
  const [revision] = useState(s.revision);
  const [pending, setPending] = useState(false);

  const normalizedSource = source.normalize('NFKC').trim().toLowerCase();
  const sourceRate = s.courses.find(c => c.id === a?.courseId)?.readingPaces?.find(p => p.source === normalizedSource)?.minutesPerPage;
  const [paceInput, setPaceInput] = useState<string>(String(sourceRate ?? spec.minutesPerPage ?? ''));
  const query = useQuery({ queryKey: ['workload', s.semester.id, s.revision, s.today], queryFn: () => services.getWorkloadOutlook({}) });
  const estimate = query.data?.items.find(i => i.id === id);

  const selectedSize = useMemo(
    () => sizeChoices[category].find(item => item.id === size) ?? sizeChoices[category][1],
    [category, size]
  );

  const previewMinutes = useMemo(() => {
    if (!a) return 60;
    const qty = exactQuantity.trim() && Number(exactQuantity) > 0 ? Number(exactQuantity) : selectedSize.quantity;
    const pageRate = category === 'reading' ? (Number(paceInput) > 0 ? Number(paceInput) : (sourceRate ?? spec.minutesPerPage ?? 4)) : unitRates[category];
    let base = qty * (category === 'reading' ? pageRate : unitRates[category]);
    if (category === 'essay') {
      base += 30;
      if (/\bresearch\b/i.test(a.title)) base *= 1.3;
    }
    if (category !== 'reading') {
      base *= complexity === 'light' ? 0.75 : complexity === 'demanding' ? 1.5 : 1;
    }
    if (category === 'exam') {
      const confidence = s.courses.find(c => c.id === a.courseId)?.confidence ?? 3;
      base *= 1 + (3 - confidence) * 0.12;
    }
    return Math.max(15, Math.round(base / 5) * 5);
  }, [a, category, complexity, exactQuantity, paceInput, s.courses, selectedSize.quantity, sourceRate, spec.minutesPerPage]);

  const previewRemaining = useMemo(() => {
    if (progressStage === 'keep') return a?.remainingCorrection?.minutes ?? estimate?.minutes ?? previewMinutes;
    const pctDone = Number(progressStage);
    return Math.max(15, Math.round((previewMinutes * (100 - pctDone) / 100) / 5) * 5);
  }, [a?.remainingCorrection?.minutes, estimate?.minutes, previewMinutes, progressStage]);

  if (!a) return <p>This assessment is unavailable.</p>;
  const dueDate = 'dueDate' in a && a.dueDate ? a.dueDate : undefined;

  return <form className="workflow workload-survey" onSubmit={async event => {
    event.preventDefault();
    const qty = exactQuantity.trim() && Number(exactQuantity) > 0 ? Number(exactQuantity) : selectedSize.quantity;
    const sourceText = category === 'reading' ? (source.trim() || undefined) : undefined;
    const paceValue = category === 'reading' && paceInput.trim() && Number(paceInput) > 0 ? Number(paceInput) : undefined;
    const workload: WorkloadInputs = {
      activity: category,
      complexity: category === 'reading' ? undefined : complexity,
      quantity: qty,
      source: sourceText,
      minutesPerPage: paceValue,
      releaseDate: releaseDate || undefined,
      finishDaysEarly: finishDaysEarly > 0 ? finishDaysEarly : undefined,
      pacing,
      useHistory
    };
    const remainingMinutes = progressStage === 'keep'
      ? undefined
      : progressStage === '0'
        ? null
        : previewRemaining;
    setPending(true);
    try {
      await save(() => services.saveWorkload({
        assessmentId: id,
        sourceRevision: revision,
        workload,
        remainingMinutes,
        estimatedStudyMinutes: null
      }), 'Workload updated from your answers.');
      close();
    } catch {} finally { setPending(false); }
  }}>
    <div className="form-context">
      <strong>{a.title}</strong>
      <p>
        {!dueDate
          ? 'Answer a few quick questions below so Motion knows how much effort this will take once a deadline is set.'
          : `Due ${monthDay(dueDate)} · Answer a few quick questions — Motion calculates the time for you.`}
      </p>
    </div>

    <fieldset className="survey-step">
      <legend>1. What kind of work is this?</legend>
      <div className="survey-chips">
        {(Object.entries(labels) as [WorkloadCategory, string][]).map(([key, text]) => (
          <button
            key={key}
            type="button"
            className={'survey-chip' + (category === key ? ' is-selected' : '')}
            aria-pressed={category === key}
            onClick={() => {
              setCategory(key);
              setExactQuantity('');
            }}
          >
            {text}
          </button>
        ))}
      </div>
    </fieldset>

    <fieldset className="survey-step">
      <legend>2. How big is it?</legend>
      <div className="survey-cards">
        {sizeChoices[category].map(option => (
          <button
            key={option.id}
            type="button"
            className={'survey-card' + (size === option.id && !exactQuantity ? ' is-selected' : '')}
            aria-pressed={size === option.id && !exactQuantity}
            onClick={() => {
              setSize(option.id);
              setExactQuantity('');
            }}
          >
            <strong>{option.label}</strong>
            <small>{option.hint}</small>
          </button>
        ))}
      </div>
    </fieldset>

    {category !== 'reading' && <fieldset className="survey-step">
      <legend>3. How comfortable do you feel with this material?</legend>
      <div className="survey-cards survey-cards-3">
        {([
          ['light', 'Comfortable', 'Familiar or straightforward'],
          ['standard', 'Typical', 'About average for this course'],
          ['demanding', 'Challenging', 'New, dense, or tricky']
        ] as const).map(([value, title, hint]) => (
          <button
            key={value}
            type="button"
            className={'survey-card' + (complexity === value ? ' is-selected' : '')}
            aria-pressed={complexity === value}
            onClick={() => setComplexity(value)}
          >
            <strong>{title}</strong>
            <small>{hint}</small>
          </button>
        ))}
      </div>
    </fieldset>}

    <fieldset className="survey-step">
      <legend>{category === 'reading' ? '3' : '4'}. How far along are you?</legend>
      <div className="survey-chips">
        {a.remainingCorrection && (
          <button type="button" className={'survey-chip' + (progressStage === 'keep' ? ' is-selected' : '')}
            aria-pressed={progressStage === 'keep'} onClick={() => setProgressStage('keep')}>
            Keep current ({duration(a.remainingCorrection.minutes)} left)
          </button>
        )}
        {([
          ['0', 'Not started'],
          ['25', 'Just started (~25%)'],
          ['50', 'Halfway (~50%)'],
          ['75', 'Mostly done (~75%)']
        ] as const).map(([value, text]) => (
          <button
            key={value}
            type="button"
            className={'survey-chip' + (progressStage === value ? ' is-selected' : '')}
            aria-pressed={progressStage === value}
            onClick={() => setProgressStage(value)}
          >
            {text}
          </button>
        ))}
      </div>
    </fieldset>

    <fieldset className="survey-step">
      <legend>{category === 'reading' ? '4' : '5'}. How would you like to pace it?</legend>
      <div className="survey-cards survey-cards-3">
        {([
          ['early', 'Start early', 'Front-load the work'],
          ['even', 'Spread evenly', 'Steady sessions'],
          ['late', 'Closer to due date', 'Save for later']
        ] as const).map(([value, title, hint]) => (
          <button
            key={value}
            type="button"
            className={'survey-card' + (pacing === value ? ' is-selected' : '')}
            aria-pressed={pacing === value}
            onClick={() => setPacing(value)}
          >
            <strong>{title}</strong>
            <small>{hint}</small>
          </button>
        ))}
      </div>
      <div className="survey-subrow">
        <span className="quiet">Aim to finish:</span>
        <div className="survey-chips">
          {([
            [0, 'On due date'],
            [1, '1 day early'],
            [2, '2 days early'],
            [3, '3 days early']
          ] as const).map(([days, text]) => (
            <button
              key={days}
              type="button"
              className={'survey-chip survey-chip-sm' + (finishDaysEarly === days ? ' is-selected' : '')}
              aria-pressed={finishDaysEarly === days}
              onClick={() => setFinishDaysEarly(days)}
            >
              {text}
            </button>
          ))}
        </div>
      </div>
    </fieldset>

    <div className="survey-summary" role="status" aria-live="polite">
      <div>
        <span>Motion’s estimate from your answers</span>
        <strong>
          About {duration(previewMinutes)} total
          {progressStage !== '0' && ` · ~${duration(previewRemaining)} remaining`}
        </strong>
      </div>
      {estimate && estimate.samples > 0 && <small>Calibrates with your {estimate.samples} comparable study reports</small>}
    </div>

    <details className="workspace-disclosure">
      <summary>More details (optional exact {units[category].toLowerCase()}, start date)</summary>
      <div className="disclosure-body edit-form">
        <div className="form-grid">
          <label>Exact {units[category].toLowerCase()} (optional)
            <input type="number" min={1} max={100000} placeholder={`Default ~${selectedSize.quantity}`}
              value={exactQuantity} onChange={e => setExactQuantity(e.target.value)}/>
          </label>
          <label>Earliest start date
            <WorkspaceDateField type="date" min={s.semester.start} max={dueDate ?? s.semester.end}
              value={releaseDate} onChange={e => setReleaseDate(e.target.value)}/>
          </label>
        </div>
        {category === 'reading' && <div className="form-grid">
          <label>Reading source (e.g. textbook name)
            <input maxLength={120} value={source} onChange={e => setSource(e.target.value)} list="reading-sources"/>
          </label>
          <datalist id="reading-sources">
            {[...new Set(academicDeadlines(s).filter(row => row.courseId === a.courseId).map(row => row.workload?.source).filter(Boolean))].map(name => <option key={name} value={name}/>)}
          </datalist>
          <label>Minutes per page
            <input type="number" step=".1" min=".1" max={120} placeholder="4"
              value={paceInput} onChange={e => setPaceInput(e.target.value)}/>
          </label>
        </div>}
        <label className="planning-toggle-card">
          <input type="checkbox" checked={useHistory} onChange={e => setUseHistory(e.target.checked)}/>
          <span>Adapt automatically using my past study reports</span>
        </label>
      </div>
    </details>

    <div className="form-actions">
      <button disabled={pending}>{pending ? 'Saving…' : 'Save workload'}</button>
      <button type="button" className="secondary" onClick={close}>Cancel</button>
    </div>
  </form>;
}
