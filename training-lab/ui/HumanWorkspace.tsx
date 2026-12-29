import { useEffect, useRef, useState } from 'react';
import type { HumanAnswer, HumanDecision, HumanDecisionInput, HumanJob, SourceSelection } from '../core/humanSchema';
import type { browseHumanDocuments, humanQueue, humanSummary } from '../core/humanReview';
import { humanAnswerSchema } from '../core/humanSchema';
import { api, useApi } from './api';
import { HumanEditor, assessmentTotal, describeDeadline } from './HumanEditors';
import { HumanEvidence, humanLayout } from './HumanEvidence';

type Queue = Awaited<ReturnType<typeof humanQueue>>;
type Summary = Awaited<ReturnType<typeof humanSummary>>;
type Browse = Awaited<ReturnType<typeof browseHumanDocuments>>;
type Filter = Queue['filter'];
type View = 'home' | 'work' | 'browse' | 'jobs' | 'key' | 'contributions' | 'impact';
type Action = HumanDecisionInput['action'];

const modes: [Filter['mode'], string][] = [
  ['recommended', 'Recommended jobs'], ['easy', 'Quick and easy'], ['difficult', 'Difficult interpretations'],
  ['assessments', 'Assessments and grouping'], ['deadlines', 'Deadlines'], ['weight', 'Weights'], ['discovery', 'Discovery'],
  ['identity', 'Course identity'], ['grading', 'Grading schemes'], ['contacts', 'Instructors and assistants'], ['schedule', 'Schedules and readings'],
];
const labelFor = (key: string) => ({ assessmentPrecision: 'Assessment precision', assessmentRecall: 'Assessment recall',
  exactDeadlines: 'Exact deadlines', assessmentWeightAccuracy: 'Assessment weights', groupWeightAccuracy: 'Group weights',
  groupingAccuracy: 'Assessment grouping', gradingSchemeAccuracy: 'Grading policy accuracy', incorrectDeadlineAssociations: 'Fewer incorrect deadline associations',
  unsupportedValues: 'Fewer unsupported values', inventedOrDuplicateRecords: 'Fewer invented or duplicate records',
})[key] ?? key;

function Proposal({ answer }: { answer: HumanAnswer }) {
  switch (answer.kind) {
    case 'deadline': return <strong>{describeDeadline(answer.value)}</strong>;
    case 'weight': return <strong>{answer.value === null ? 'Weight left open' : answer.value + '%'}</strong>;
    case 'identity': return <p>{[answer.code, answer.title, answer.term, answer.academicYear].filter(Boolean).join(' · ') || 'Course identity left open'}</p>;
    case 'contacts': return answer.items.length ? <ul>{answer.items.map((p, i) => <li key={i}>{p.name || p.email} · {p.role === 'ta' ? 'Teaching assistant' : p.role}{p.office && ' · ' + p.office}</li>)}</ul> : <p>No contacts extracted.</p>;
    case 'schedule': return answer.items.length ? <ul className="human-proposal-list">{answer.items.map((a, i) => <li key={i}>{a.title}{a.start && ' · ' + a.start}
      {a.week && ' · Week ' + a.week}{a.startTime && ' · ' + a.startTime}{a.endTime && '–' + a.endTime}</li>)}</ul> : <p>No schedule entries extracted.</p>;
    case 'grading': return <div className="stack">
      <p>{answer.value.mode === 'unknown' ? 'Grading mode left open' : answer.value.mode === 'schemes' ? 'Alternative schemes' :
        answer.value.mode === 'passFail' ? 'Pass / fail' : answer.value.mode === 'weighted' ? 'Weighted grading' : 'Informational'}
      {answer.value.selection === 'highest' && ' · automatically use the best scheme'}</p>
      {answer.value.schemes.map((s, i) => <details key={i} open={i === 0}>
        <summary>{s.label} · {Number(s.rules.filter(r => !['bonus', 'minimum', 'redistribution'].includes(r.kind)).reduce((sum, r) => sum + (r.weight ?? 0), 0).toFixed(3))}% counted</summary>
        <ul className="human-proposal-list">{s.rules.map((r, j) => <li key={j}>{r.label}{r.weight == null ? ' · Weight open' : ' · ' + r.weight + '%'}{r.condition && ' · ' + r.condition}</li>)}</ul>
      </details>)}{answer.value.notes && <p>{answer.value.notes}</p>}
    </div>;
    case 'assessments':
    case 'discovery': return answer.items.length ? <div>
      {answer.kind === 'assessments' && <p>{Number(assessmentTotal(answer.items).toFixed(3))}% total across top-level assessments</p>}
      <ul className="human-proposal-list">{answer.items.map(a => <li key={a.id}>{a.title}{a.parent ? ' · In ' + answer.items.find(p => p.id === a.parent)?.title : ''}
        {a.weight !== null && ' · ' + a.weight + '%'}{a.deadline.state !== 'insufficient' && ' · ' + describeDeadline(a.deadline)}</li>)}</ul>
    </div> : <p>No assessments extracted for this review.</p>;
  }
}

type Draft = { answer: HumanAnswer; editing: boolean; evidence: SourceSelection[]; note: string; reporting: boolean };
function WorkJob({ actor, job, initial, prior, busy, save }: { actor: string; job: HumanJob; initial?: HumanAnswer; prior?: HumanDecision; busy: boolean;
  save: (action: Action, values: Partial<HumanDecisionInput>) => void }) {
  const storage = 'motion-human-draft/' + actor + '/' + job.id;
  const [draft, setDraft] = useState<Draft>(() => {
    const fallback: Draft = { answer: initial ?? job.prediction, editing: false,
      evidence: prior?.evidence.flatMap(e => e.rowIndex === undefined ? [] : [{ row: e.rowIndex }]) ?? [], note: '', reporting: false };
    try {
      const stored = localStorage.getItem(storage);
      if (stored) return { ...fallback, ...JSON.parse(stored) };
    } catch { /* Optional browser draft storage. */ }
    return fallback;
  });
  const [alternative, setAlternative] = useState<number>();
  const [validation, setValidation] = useState('');
  const started = useRef(performance.now());
  const active = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const change = (values: Partial<Draft>) => setDraft(current => ({ ...current, ...values }));
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    try { localStorage.setItem(storage, JSON.stringify(draft)); } catch { /* Browser storage can be disabled. */ }
  }, [draft, storage]);
  useEffect(() => {
    function visibility() {
      if (document.hidden) active.current += (performance.now() - started.current) / 1000;
      else started.current = performance.now();
    }
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);
  function submit(action: Action) {
    if (busy) return;
    setValidation('');
    if (action === 'edit') {
      const parsed = humanAnswerSchema.safeParse(draft.answer);
      if (!parsed.success) { setValidation(parsed.error.issues[0]?.message ?? 'Check the correction and try again.'); return; }
    }
    save(action, { answer: action === 'edit' ? draft.answer : undefined, alternative, evidence: draft.evidence, note: draft.note || undefined,
      seconds: Math.min(3600, Math.round(active.current + (document.hidden ? 0 : (performance.now() - started.current) / 1000))), previous: prior?.id });
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat || busy || e.defaultPrevented || draft.editing || draft.reporting ||
          (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, button, a, summary, [contenteditable]'))) return;
      if (e.key === 'c') { e.preventDefault(); submit(job.kind === 'discovery' ? 'confirm' : alternative !== undefined ? 'alternative' : 'confirm'); }
      if (e.key === 'e') { e.preventDefault(); change({ editing: true }); }
      if (e.key === 's') { e.preventDefault(); submit('skip'); }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const evidence = alternative === undefined ? job.evidence : job.alternatives[alternative].evidence;
  return <div className="human-work">
    <section className="panel human-question" aria-label="Annotation job">
      <p className="muted">{job.label} · {job.institution}{job.eligibility !== 'training' && ' · Evaluation or restricted'}</p>
      <h2 tabIndex={-1} ref={heading}>{job.question}</h2>
      <div className="human-proposed"><div className="row"><h3>Motion’s proposed answer</h3></div><Proposal answer={job.prediction}/></div>
      <p className="muted">{job.explanation}</p>
      {initial && JSON.stringify(initial) !== JSON.stringify(job.prediction) && <details><summary>Current reviewed answer</summary><Proposal answer={initial}/></details>}
      {!draft.editing && job.alternatives.length > 0 && <fieldset className="human-box"><legend>Alternative interpretations</legend>
        <label className="check"><input type="radio" name="human-alternative" checked={alternative === undefined} onChange={() => setAlternative(undefined)}/>Motion’s answer</label>
        {job.alternatives.map((option, i) => <label className="check" key={i}><input type="radio" name="human-alternative"
          checked={alternative === i} onChange={() => setAlternative(i)}/>{option.label}{option.evidence.length ? ' · Page ' + option.evidence.map(e => e.page).filter((p, j, a) => a.indexOf(p) === j).join(', ') : ''}</label>)}
      </fieldset>}
      {draft.editing && <form className="stack" onSubmit={e => { e.preventDefault(); submit('edit'); }}>
        <HumanEditor answer={draft.answer} change={answer => change({ answer })} period={job.period}/>
        <div className="row"><button type="submit" disabled={busy}>Save correction</button>
          <button type="button" className="secondary" onClick={() => change({ editing: false })}>Close editor</button></div>
      </form>}
      {validation && <p className="error" role="alert">{validation}</p>}
      {draft.reporting && <label>Extraction issue<textarea value={draft.note} onChange={e => change({ note: e.target.value })} rows={2}
        placeholder="For example, the grading table has missing rows."/></label>}
      <div className="row">
        {!draft.editing && !draft.reporting && <>
          <button type="button" disabled={busy} onClick={() => submit(alternative === undefined ? 'confirm' : 'alternative')}>
            {job.kind === 'discovery' ? 'I checked the whole page' : alternative === undefined ? 'Correct' : 'Use alternative'}</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => change({ editing: true,
            ...(alternative === undefined ? {} : { answer: job.alternatives[alternative].answer }) })}>Edit</button>
          {['deadline', 'weight'].includes(job.kind) && <button type="button" className="secondary" disabled={busy} onClick={() => submit('not-specified')}>Not specified</button>}
        </>}
        {!draft.reporting && <button type="button" className="secondary" disabled={busy} onClick={() => submit('insufficient')}>Insufficient evidence</button>}
        <button type="button" className="secondary" disabled={busy} onClick={() => submit('skip')}>Skip</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => draft.reporting ? submit('extraction') : change({ reporting: true })}>
          {draft.reporting ? 'Save extraction report' : 'Report extraction problem'}</button>
        {draft.reporting && <button type="button" className="link" onClick={() => change({ reporting: false })}>Cancel report</button>}
      </div>
      {!draft.editing && !draft.reporting && <p className="muted">Keyboard shortcuts · C confirm · E edit · S skip</p>}
      {busy && <p role="status">Saving…</p>}
    </section>
    <HumanEvidence job={job} evidence={evidence} selected={draft.evidence} select={evidence => change({ evidence })}/>
  </div>;
}

export function HumanWorkspace({ actor }: { actor: string }) {
  const reviewer = actor.startsWith('human:') ? actor : 'human:reviewer';
  const [view, setView] = useState<View>('home');
  const [queue, setQueue] = useState<Queue>();
  const [filter, setFilter] = useState<Filter>({ mode: 'recommended' });
  const [search, setSearch] = useState('');
  const [institution, setInstitution] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<HumanDecision>();
  const request = useRef<{ data: string; id: string } | undefined>(undefined);
  const summary = useApi<Summary>('/human/summary?actor=' + encodeURIComponent(reviewer));
  const browsing = view === 'browse' || view === 'key' || view === 'jobs';
  const browse = useApi<Browse>(browsing ? '/human/documents' : null);
  useEffect(() => { setView('home'); setQueue(undefined); setSaved(undefined); setError(''); }, [reviewer]);
  useEffect(() => {
    if (!queue?.upcoming.length) return;
    const timer = window.setTimeout(() => { for (const j of queue.upcoming) void humanLayout(j).catch(() => undefined); }, 160);
    return () => window.clearTimeout(timer);
  }, [queue]);

  async function act(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError('');
    try { await task(); } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  function open(f?: Filter, jobId?: string) {
    void act(async () => {
      setQueue(await api<Queue>('/human/session', { actor: reviewer, filter: f, jobId }));
      setView('work'); setSaved(undefined);
      void summary.reload();
    });
  }
  function save(action: Action, values: Partial<HumanDecisionInput>) {
    const job = queue?.job;
    if (!job) return;
    const payload = { jobId: job.id, action, ...values };
    const data = JSON.stringify({ ...payload, seconds: undefined });
    if (request.current?.data !== data) request.current = { data, id: crypto.randomUUID() };
    const requestId = request.current.id;
    void act(async () => {
      const result = await api<{ queue: Queue; decision: HumanDecision }>('/human/decision', { actor: reviewer, ...payload, requestId });
      try { localStorage.removeItem('motion-human-draft/' + reviewer + '/' + job.id); } catch { /* Optional browser draft. */ }
      request.current = undefined;
      setSaved(result.decision); setQueue(result.queue); void summary.reload();
    });
  }
  function undo(id: string) {
    void act(async () => {
      setQueue(await api<Queue>('/human/undo', { actor: reviewer, id }));
      setSaved(undefined); setView('work'); void summary.reload();
    });
  }
  const info = summary.data;
  const matches = (browse.data?.documents ?? []).filter(d => (!institution || (d.institution ?? 'Institution unknown') === institution)
    && (!search.trim() || [d.name, d.code, d.filename, d.institution].some(s => s?.toLowerCase().includes(search.trim().toLowerCase()))));

  return <div className="stack human-workspace">
    <div className="section-head"><div><h2>Human Workspace</h2><p className="muted">Review Motion’s answers against the original syllabi.</p></div>
      {view !== 'home' && <button type="button" className="secondary" onClick={() => { setView('home'); setError(''); void summary.reload(); }}>Workspace home</button>}</div>
    {error && <p className="error" role="alert">{error}</p>}
    {view === 'home' && <>
      <div className="panel">
        <div className="row">
          <button type="button" disabled={busy} onClick={() => open({ mode: 'recommended' })}>{busy ? 'Opening job…' : 'Quick Work'}</button>
          <button type="button" className="secondary" disabled={busy || !info?.resume} onClick={() => open()}>Continue Previous Session</button>
          <button type="button" className="secondary" onClick={() => setView('browse')}>Browse Syllabi</button>
          <button type="button" className="secondary" onClick={() => setView('jobs')}>Choose Job Type</button>
        </div>
        {info?.pilot && <p className="muted">{info.pilot.completed} of {info.pilot.ready} pilot decisions completed</p>}
        <div className="row">
          <button type="button" className="secondary" onClick={() => setView('key')}>Build Complete Answer Key</button>
          <button type="button" className="secondary" onClick={() => { setView('contributions'); void summary.reload(); }}>Review My Contributions</button>
          <button type="button" className="secondary" onClick={() => { setView('impact'); void summary.reload(); }}>Training Impact</button>
        </div>
      </div>
      {summary.error && <p className="error">{summary.error}</p>}
    </>}
    {view === 'jobs' && <section className="panel"><h3>Choose Job Type</h3>
      <div className="row">
        <label>Job type<select value={filter.mode} onChange={e => setFilter({ ...filter, mode: e.target.value as Filter['mode'] })}>{modes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Institution<select value={institution} onChange={e => setInstitution(e.target.value)}><option value="">Any institution</option>
          {browse.data?.institutions.map(i => <option key={i}>{i}</option>)}</select></label>
        <button type="button" disabled={busy} onClick={() => open({ ...filter, institution: institution || undefined })}>Start review</button>
      </div>{browse.error && <p className="error">{browse.error}</p>}
    </section>}
    {(view === 'browse' || view === 'key') && <section className="panel"><h3>{view === 'browse' ? 'Browse Syllabi' : 'Build Complete Answer Key'}</h3>
      <div className="row"><label>Find a syllabus<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Course, institution, or file"/></label>
        <label>Institution<select value={institution} onChange={e => setInstitution(e.target.value)}><option value="">Any institution</option>
          {browse.data?.institutions.map(i => <option key={i}>{i}</option>)}</select></label></div>
      {browse.loading && <p role="status">Loading syllabi…</p>}{browse.error && <p className="error">{browse.error}</p>}
      {browse.data && <div className="human-browse"><p className="muted">{matches.length} matching syllabi{matches.length > 80 && ' · showing first 80'}</p>
        {matches.slice(0, 80).map(d => <div className="human-box human-doc" key={d.id}><div><strong>{d.code || d.filename}</strong> {d.name}
          <p className="muted">{[d.institution, d.term, info?.keys.find(k => k.docId === d.id)?.status ?? 'Unreviewed', d.eligibility !== 'training' && 'Evaluation or restricted'].filter(Boolean).join(' · ')}</p>
        </div><button type="button" className="secondary small" disabled={busy} onClick={() => open({ docId: d.id, mode: view === 'key' ? 'answer-key' : 'recommended' })}>
          {view === 'key' ? 'Open answer key' : 'Review syllabus'}</button></div>)}
      </div>}
    </section>}
    {view === 'work' && queue && <>
      <div className="row" aria-live="polite">{saved && <><span className="success">{saved.action === 'skip' ? 'Skipped' : 'Decision saved'}</span>
        <button type="button" className="secondary small" disabled={busy} onClick={() => undo(saved.id)}>Undo</button></>}
        {queue.key ? <strong>{queue.key.status} · {queue.key.sections} sections · {queue.key.pages} pages checked</strong>
          : info?.pilot && <span className="muted">{queue.pilotReady} pilot jobs still available</span>}
      </div>
      {queue.key && <details className="panel"><summary>Answer key steps</summary><div className="human-key-steps">
        <a className="button secondary small" href={'/api/human/key/' + queue.filter.docId + '?actor=' + encodeURIComponent(reviewer)}>Download answer key</a>
        {queue.key.entries.map(e => <button key={e.id} type="button" className="secondary small" disabled={busy} onClick={() => open(queue.filter, e.id)}>
          {e.done ? 'Reviewed · ' : e.needsReview ? 'Needs review · ' : ''}{e.page ? 'Page ' + e.page + ' completeness' : e.question}</button>)}
      </div></details>}
      {queue.job ? <WorkJob key={reviewer + queue.job.id + (queue.prior?.id ?? '')} actor={reviewer} job={queue.job} initial={queue.initial} prior={queue.prior} busy={busy} save={save}/>
        : <div className="panel"><h3>{queue.key?.status === 'Fully verified' ? 'Answer key complete' : 'No more jobs in this session'}</h3>
          {queue.key?.status === 'Requires adjudication' && <p>Reopen flagged steps from the answer key to resolve open questions.</p>}
          <button type="button" className="secondary" disabled={busy} onClick={() => open({ mode: 'recommended' })}>Return to Quick Work</button></div>}
    </>}
    {view === 'contributions' && <section className="panel"><h3>Review My Contributions</h3>
      {!info?.contributions.length && <p>{summary.loading ? 'Loading contributions…' : 'Your saved decisions will appear here.'}</p>}
      {info?.contributions.map(d => <div className="human-box human-doc" key={d.id}><div><strong>{d.question}</strong>
        <p className="muted">{d.label} · {d.action} · {d.status}{d.category && ' · ' + d.category} · {new Date(d.at).toLocaleString()}</p></div>
        {d.active && <div className="row"><button type="button" className="secondary small" disabled={busy} onClick={() => open({ mode: 'recommended', docId: d.docId }, d.jobId)}>Reopen</button>
          <button type="button" className="secondary small" disabled={busy} onClick={() => undo(d.id)}>Undo</button></div>}</div>)}
    </section>}
    {view === 'impact' && <section className="panel"><h3>Training Impact</h3>
      {info && <>
        <dl className="human-impact">
          <div><dt>Decisions completed</dt><dd>{info.decisions}</dd></div><div><dt>Errors corrected</dt><dd>{info.corrections}</dd></div>
          <div><dt>Missing information discovered</dt><dd>{info.discoveries}</dd></div><div><dt>Complete answer keys</dt><dd>{info.keys.filter(k => k.status === 'Fully verified').length}</dd></div>
          <div><dt>Awaiting training use</dt><dd>{info.awaiting}</dd></div><div><dt>Independently checked</dt><dd>{info.validated}</dd></div>
          <div><dt>Used in training experiments</dt><dd>{info.consumed}</dd></div><div><dt>Evaluation only</dt><dd>{info.evaluationOnly}</dd></div>
          <div><dt>Time reviewing</dt><dd>{Math.floor(info.seconds / 60)} min {info.seconds % 60} s</dd></div>
          <div><dt>Improvements on unseen syllabi</dt><dd>{info.experiments.filter(e => e.passed).length}</dd></div>
          <div><dt>Deployed improvements</dt><dd>{info.experiments.filter(e => e.deployed).length}</dd></div>
        </dl>
        {Object.keys(info.categories).length > 0 && <div><h3>Failure categories reviewed</h3><ul>{Object.entries(info.categories).map(([name, count]) => <li key={name}>{name} · {count}</li>)}</ul></div>}
        {info.experiments.map(e => <p key={e.id}>{e.candidate} · {e.passed ? e.gains.map(labelFor).join(', ') : 'Candidate did not pass the comparison gate'}{e.deployed && ' · Deployed'}</p>)}
        {!info.experiments.length && <p>Importer impact will appear here after a candidate is compared with the frozen baseline.</p>}
      </>}
    </section>}
  </div>;
}
