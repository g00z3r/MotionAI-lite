import { useEffect, useMemo, useState } from 'react';
import { SyllabusSourcePage } from '../../src/features/academic-ui/SyllabusSourcePage';
import { api, fmt, useApi } from './api';
import { Semantics } from './Semantics';

type Evidence = { page: number; text: string; box?: { x: number; y: number; width: number; height: number }; rowIndex?: number; method?: string };
const kinds = ['identity', 'assessment', 'group', 'gradingPolicy', 'contact', 'activity', 'exception'] as const;
const kindLabel: Record<string, string> = { identity: 'Course identity', assessment: 'Assessments', group: 'Grouped assessments', gradingPolicy: 'Grading policy', contact: 'Contacts', activity: 'Class schedule', exception: 'Teaching exceptions' };
const fieldsOf: Record<string, string[]> = {
  identity: ['courseCode', 'courseName', 'term'], assessment: ['title', 'dueDate', 'releaseDate', 'weightPercent', 'deadlineStatus', 'optional'],
  group: ['title', 'weightPercent', 'count', 'itemWeight'], gradingPolicy: ['mode', 'executable', 'selection', 'schemeCount'],
  contact: ['name', 'role', 'email', 'office'], activity: ['kind', 'title', 'weekdays', 'startTime', 'endTime', 'startDate', 'endDate', 'location'],
  exception: ['title', 'startDate', 'endDate', 'kind'],
};
const dateFields = new Set(['dueDate', 'releaseDate', 'startDate', 'endDate']);
const numberFields = new Set(['weightPercent', 'itemWeight', 'count', 'schemeCount']);
const boolFields = new Set(['optional', 'executable']);
const label = (f: string) => f.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase()).replace('Percent', ' %');
const dateRoles = ['deadline', 'release', 'teaching-schedule', 'other'];
const sectionKinds = ['course-info', 'contacts', 'schedule', 'assessments', 'grading-policy', 'topics-readings', 'policies-admin', 'other'];

function parseValue(field: string, raw: string): unknown {
  const text = raw.trim();
  if (!text) return null;
  if (numberFields.has(field)) { const n = Number(text); return Number.isFinite(n) ? n : null; }
  if (boolFields.has(field)) return text === 'true';
  if (field === 'weekdays') return text.split(/[,\s]+/).map(Number).filter(n => n >= 1 && n <= 7);
  return text;
}
const toInput = (v: unknown) => v === null || v === undefined ? '' : Array.isArray(v) ? v.join(',') : String(v);

function Verification({ value }: { value: string }) {
  const text = { proposed: 'Proposed', verified: 'Verified', 'independently-validated': 'Independently validated', disputed: 'Disputed' }[value] ?? value;
  return <span className={`chip v-${value}`}>{text}</span>;
}

function FieldRow({ record, field, onOps, disabled }: { record: any; field: string; onOps: (ops: any[]) => void; disabled: boolean }) {
  const current = record.value[field];
  const [draft, setDraft] = useState(toInput(current));
  useEffect(() => setDraft(toInput(current)), [current]);
  const status = record.fields[field];
  const proposed = record.proposed?.[field];
  const changed = toInput(proposed) !== toInput(current) && record.proposed;
  const commit = () => { if (draft !== toInput(current)) onOps([{ op: 'correctField', recordId: record.id, field, value: parseValue(field, draft) }]); };
  return <div className={`field f-${status}`}>
    <label htmlFor={`${record.id}-${field}`}>{label(field)}</label>
    {boolFields.has(field)
      ? <select id={`${record.id}-${field}`} disabled={disabled} value={draft} onChange={e => { setDraft(e.target.value); onOps([{ op: 'correctField', recordId: record.id, field, value: parseValue(field, e.target.value) }]); }}>
          <option value="">—</option><option value="true">Yes</option><option value="false">No</option></select>
      : <input id={`${record.id}-${field}`} disabled={disabled} type={dateFields.has(field) ? 'date' : numberFields.has(field) ? 'number' : 'text'} value={draft}
          placeholder={field === 'weekdays' ? '1=Mon … 7=Sun' : 'not stated'} onChange={e => setDraft(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') commit(); }}/>}
    <span className={`fstatus s-${status}`} title={record.notes?.[field]}>{status}</span>
    <span className="factions">
      <button type="button" className="icon" disabled={disabled} title="Approve this field" aria-label={`Approve ${label(field)}`} onClick={() => onOps([{ op: 'approveField', recordId: record.id, field }])}>✓</button>
      <button type="button" className="icon" disabled={disabled} title="Genuinely ambiguous in the source" aria-label={`Mark ${label(field)} ambiguous`} onClick={() => { const note = prompt('Why is this ambiguous?') ?? undefined; onOps([{ op: 'markAmbiguous', recordId: record.id, field, note: note || undefined }]); }}>?</button>
    </span>
    {changed && <span className="was">Interpreter: {fmt(proposed)}</span>}
  </div>;
}

function RecordCard({ record, groups, onOps, onFocus }: { record: any; groups: any[]; onOps: (ops: any[]) => void; onFocus: (e: Evidence) => void }) {
  const pending = Object.values(record.fields).filter(s => s === 'pending').length;
  const title = record.value.title ?? record.value.name ?? record.value.courseCode ?? record.value.mode ?? record.id;
  return <article className={`record ${record.deleted ? 'deleted' : ''}`}>
    <header>
      <div><strong>{String(title)}</strong>
        <span className="muted"> · {record.origin === 'added' ? 'added by reviewer' : 'interpreter'}{record.confidence !== undefined ? ` · confidence ${Math.round(record.confidence * 100)}%` : ''}</span></div>
      <div className="row">
        <Verification value={record.verification}/>
        {record.deleted && <span className="chip warn">Deleted ({record.deleted.reason})</span>}
        {record.proposedDeletion && <span className="chip warn">Deletion proposed by {record.proposedDeletion.actor.type}</span>}
        {record.checks?.some((c: any) => c.actor.type === 'legacy-fixture') && <span className="chip" title={record.checks.map((c: any) => `${c.actor.type}: ${JSON.stringify(c.values)}`).join('\n')}>Fixture check</span>}
      </div>
    </header>
    {!record.deleted && fieldsOf[record.kind].map(f => <FieldRow key={f} record={record} field={f} onOps={onOps} disabled={false}/>)}
    {record.kind === 'assessment' && !record.deleted && groups.length > 0 && <div className="field">
      <label htmlFor={`${record.id}-parent`}>Part of</label>
      <select id={`${record.id}-parent`} value={record.parentRecordId ?? ''} onChange={e => onOps([{ op: 'setParent', recordId: record.id, parentRecordId: e.target.value || null }])}>
        <option value="">No group</option>{groups.map(g => <option key={g.id} value={g.id}>{g.value.title}</option>)}
      </select>
    </div>}
    <footer className="row">
      {record.evidence.slice(0, 6).map((e: Evidence, i: number) => <button key={i} type="button" className="link" onClick={() => onFocus(e)}>p.{e.page} “{e.text.slice(0, 28)}…”</button>)}
      <span className="spacer"/>
      {record.deleted
        ? <button type="button" className="secondary small" onClick={() => onOps([{ op: 'restoreRecord', recordId: record.id }])}>Restore</button>
        : <>
          {pending > 0 && <button type="button" className="small" onClick={() => onOps([{ op: 'approveRecord', recordId: record.id }])}>Approve record</button>}
          <button type="button" className="secondary small" onClick={() => onOps([{ op: 'deleteRecord', recordId: record.id, reason: 'fabricated' }])}>Not in source</button>
          <button type="button" className="secondary small" onClick={() => onOps([{ op: 'deleteRecord', recordId: record.id, reason: 'duplicate' }])}>Duplicate</button>
          <button type="button" className="secondary small" title="In the source, but not a course record of this kind" onClick={() => onOps([{ op: 'deleteRecord', recordId: record.id, reason: 'irrelevant' }])}>Not applicable</button>
        </>}
    </footer>
  </article>;
}

function AddRecord({ selected, onOps }: { selected?: Evidence; onOps: (ops: any[]) => void }) {
  const [kind, setKind] = useState('assessment');
  const [values, setValues] = useState<Record<string, string>>({});
  return <details className="add">
    <summary>Add a missing record</summary>
    <div className="grid3">
      <label>Kind<select value={kind} onChange={e => { setKind(e.target.value); setValues({}); }}>{kinds.map(k => <option key={k} value={k}>{kindLabel[k]}</option>)}</select></label>
      {fieldsOf[kind].map(f => <label key={f}>{label(f)}<input type={dateFields.has(f) ? 'date' : numberFields.has(f) ? 'number' : 'text'} value={values[f] ?? ''} onChange={e => setValues({ ...values, [f]: e.target.value })}/></label>)}
    </div>
    <p className="muted">{selected ? <>Evidence: p.{selected.page} “{selected.text.slice(0, 80)}”</> : 'Select the source row that states it (in the source rows list) to attach evidence.'}</p>
    <button type="button" onClick={() => {
      onOps([{ op: 'addRecord', kind, value: Object.fromEntries(Object.entries(values).map(([f, v]) => [f, parseValue(f, v)])), evidence: selected ? [{ page: selected.page, text: selected.text, box: selected.box, method: 'row', rowIndex: selected.rowIndex }] : [] }]);
      setValues({});
    }}>Add record</button>
  </details>;
}

export function Review({ docId, onNext, onOpen }: { docId?: string; onNext: () => Promise<any>; onOpen: (id: string) => void }) {
  const view = useApi(docId ? `/documents/${docId}?history=1` : null, [docId]);
  const [tab, setTab] = useState<'records' | 'semantics' | 'dates' | 'sections' | 'questions' | 'history'>('records');
  const [focus, setFocus] = useState<{ page: number; evidence?: Evidence }>({ page: 1 });
  const [selected, setSelected] = useState<Evidence>();
  const [file, setFile] = useState<File>();
  const [message, setMessage] = useState<string>();
  const v = view.data;
  const format = v?.meta.format;
  useEffect(() => {
    setFile(undefined); setFocus({ page: 1 }); setSelected(undefined); setMessage(undefined);
    if (!docId || format !== 'pdf') return;
    let alive = true;
    void fetch(`/api/documents/${docId}/source`).then(r => r.blob()).then(b => { if (alive) setFile(new File([b], v?.meta.filename ?? 'source.pdf', { type: 'application/pdf' })); });
    return () => { alive = false; };
  }, [docId, format]);

  async function send(ops: any[]) {
    try {
      const result = await api(`/documents/${docId}/ops`, { ops, baseRev: v?.annotation.rev });
      setMessage(undefined);
      await view.reload();
      return result;
    } catch (e) {
      setMessage((e as Error).message);
      await view.reload();
    }
  }
  const records: any[] = v?.annotation.records ?? [];
  const groups = records.filter(r => r.kind === 'group' && !r.deleted);
  const pendingTotal = records.filter(r => !r.deleted).reduce((n, r) => n + Object.values(r.fields).filter(s => s === 'pending').length, 0);
  const rowsOnPage = useMemo(() => (v?.rows ?? []).filter((r: any) => format !== 'pdf' || r.page === focus.page), [v, focus.page, format]);
  const focusOn = (e: Evidence) => setFocus({ page: e.page, evidence: e });

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'n') { e.preventDefault(); void onNext(); }
      if (e.key === 'a') {
        const first = records.find(r => !r.deleted && Object.values(r.fields).includes('pending'));
        if (first) { e.preventDefault(); void send([{ op: 'approveRecord', recordId: first.id }]); }
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  if (!docId) return <section className="panel empty-state"><h2>Nothing open</h2><p>Choose a document in the corpus, or let the Lab pick the most useful one.</p><button type="button" onClick={() => void onNext()}>Review next</button></section>;
  if (view.error) return <section className="panel"><p className="error">{view.error}</p></section>;
  if (!v) return <section className="panel"><p role="status">Loading document…</p></section>;
  const a = v.annotation;
  return <div className="review">
    <section className="panel review-head">
      <div>
        <h2>{v.meta.courseCode?.value ?? v.meta.filename}</h2>
        <p className="muted">{v.meta.filename} · {v.meta.institution?.value ?? 'Institution unknown'} · {v.meta.term?.value ?? 'term unknown'} · rev {a.rev}</p>
      </div>
      <div className="row">
        <span className={`status ${a.status}`}>{a.status}</span>
        <span className="muted">{pendingTotal} fields to check</span>
        <button type="button" onClick={() => void send([{ op: 'approveDocument' }])} title="Approve every remaining field and confirm nothing is missing">Approve document</button>
        <button type="button" className="secondary" onClick={() => { const note = prompt('What is unclear about this document?'); if (note) void send([{ op: 'flagDocument', note }]); }}>Flag</button>
        <button type="button" className="secondary" onClick={async () => { const n = await onNext(); if (n.docId) onOpen(n.docId); else setMessage(n.reason); }} title="Keyboard: N">Next document</button>
      </div>
      {message && <p className="error" role="alert">{message}</p>}
    </section>
    <div className="review-grid">
      <section className="panel source">
        {format === 'pdf' && file
          ? <SyllabusSourcePage file={file} page={focus.page} onPage={page => setFocus({ page })} evidence={focus.evidence?.page === focus.page ? focus.evidence as any : undefined}/>
          : format === 'pdf' ? <p role="status">Loading source…</p> : null}
        <details open={format !== 'pdf'} className="rows">
          <summary>Source rows{format === 'pdf' ? ` on page ${focus.page}` : ''} ({rowsOnPage.length})</summary>
          <ol className="row-list">
            {rowsOnPage.map((r: any) => <li key={r.index} className={`${selected?.rowIndex === r.index ? 'selected' : ''} ${focus.evidence?.rowIndex === r.index ? 'focused' : ''}`}>
              <button type="button" onClick={() => { const e = { page: r.page, text: r.text, box: r.box, rowIndex: r.index }; setSelected(e); setFocus({ page: r.page, evidence: e }); }}>
                {r.heading && r.heading === r.text ? <strong>{r.text}</strong> : r.text}
              </button>
            </li>)}
          </ol>
        </details>
      </section>
      <section className="panel interpretation">
        <div className="subtabs" role="tablist">
          {(['records', 'semantics', 'dates', 'sections', 'questions', 'history'] as const).map(t => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'active' : ''} type="button" onClick={() => setTab(t)}>
            {t === 'records' ? `Records (${records.filter(r => !r.deleted).length})`
              : t === 'semantics' ? 'Semantics'
              : t === 'dates' ? `Dates (${v.dateMentions.length})`
              : t === 'sections' ? `Sections (${v.sections.length})`
              : t === 'history' ? `History (${v.history?.length ?? 0})`
              : `Questions (${(v.interpretation?.reviewIssues.length ?? 0) + (v.interpretation?.resolutionTasks.length ?? 0) + a.flags.filter((f: any) => !f.resolved).length})`}
          </button>)}
        </div>
        {tab === 'semantics' && <Semantics key={docId} docId={docId} items={v.semantic ?? []} rows={v.rows ?? []}
          recordRefs={records.filter(r => !r.deleted).map(r => ({ id: r.id, label: r.value.title ?? r.value.name ?? r.value.courseName ?? r.kind }))}
          selected={selected?.rowIndex} onEvidence={r => { const evidence = { ...r, rowIndex: r.index }; setSelected(evidence); focusOn(evidence); }}
          send={send} reload={view.reload}/>}
        {tab === 'records' && <div className="stack">
          {kinds.map(kind => {
            const items = records.filter(r => r.kind === kind);
            return <div key={kind} className="kind">
              <div className="kind-head"><h3>{kindLabel[kind]}</h3>
                <label className="check"><input type="checkbox" checked={!!a.coverage[kind]} onChange={e => void send([{ op: 'setCoverage', kind, reviewed: e.target.checked }])}/> Nothing missing</label></div>
              {items.map(r => <RecordCard key={r.id} record={r} groups={groups} onOps={send} onFocus={focusOn}/>)}
              {!items.length && <p className="muted">None found by the interpreter.</p>}
            </div>;
          })}
          <AddRecord selected={selected} onOps={send}/>
        </div>}
        {tab === 'dates' && <table className="compact">
          <thead><tr><th>Date</th><th>Context</th><th>Interpreter</th>{v.models.dateRole && <th>Model</th>}<th>Label</th></tr></thead>
          <tbody>{v.dateMentions.map((m: any) => <tr key={m.id} className={m.gold && m.gold.label !== m.baseline ? 'disagree' : ''} onClick={() => focusOn({ page: m.page, text: m.text, box: m.box, rowIndex: m.rowIndex })}>
            <td className="mono">{m.date}</td><td className="ctx">{m.text.slice(0, 120)}</td><td>{m.baseline}</td>
            {v.models.dateRole && <td>{m.model?.label} <span className="muted">{m.model ? Math.round(m.model.confidence * 100) + '%' : ''}</span></td>}
            <td><select aria-label={`Role of ${m.date}`} value={m.gold?.label ?? ''} onClick={e => e.stopPropagation()} onChange={e => void send([{ op: 'labelDateMention', id: m.id, label: e.target.value }])}>
              <option value="" disabled>{m.gold ? '' : 'unknown'}</option>{dateRoles.map(r => <option key={r} value={r}>{r}</option>)}</select>
              {m.gold && <span className="block muted">{m.gold.source.kind} · {m.gold.source.verification}</span>}</td>
          </tr>)}</tbody>
        </table>}
        {tab === 'sections' && <div className="stack">
          <div className="row"><button type="button" className="secondary small" onClick={() => void send(v.sections.filter((s: any) => !s.gold).map((s: any) => ({ op: 'labelSection', id: s.id, label: s.proposed })))}>Accept suggested labels for unlabeled sections</button></div>
          <table className="compact">
            <thead><tr><th>Heading</th><th>Opening text</th><th>Suggested</th>{v.models.sectionKind && <th>Model</th>}<th>Label</th></tr></thead>
            <tbody>{v.sections.map((s: any) => <tr key={s.id} onClick={() => focusOn({ page: s.page, text: s.heading, box: s.box, rowIndex: s.firstRow })}>
              <td>{s.heading || <span className="muted">(no heading)</span>}</td><td className="ctx">{s.body.slice(0, 100)}</td><td>{s.proposed}</td>
              {v.models.sectionKind && <td>{s.model?.label}</td>}
              <td><select aria-label={`Kind of section ${s.heading}`} value={s.gold?.label ?? ''} onClick={e => e.stopPropagation()} onChange={e => void send([{ op: 'labelSection', id: s.id, label: e.target.value }])}>
                <option value="" disabled>unlabeled</option>{sectionKinds.map(k => <option key={k} value={k}>{k}</option>)}</select>
                {s.gold && <span className="block muted">{s.gold.source.verification}</span>}</td>
            </tr>)}</tbody>
          </table>
        </div>}
        {tab === 'questions' && <div className="stack">
          {a.flags.map((f: any, i: number) => <p key={i} className={f.resolved ? 'muted' : 'warn-box'}>{f.resolved ? 'Resolved: ' : ''}{f.note} <span className="muted">— {f.actor.type}:{f.actor.id}</span></p>)}
          {a.flags.some((f: any) => !f.resolved) && <button type="button" className="secondary small" onClick={() => void send([{ op: 'resolveFlags' }])}>Mark flags resolved</button>}
          <h3>Questions the importer would ask a student</h3>
          <ul>{v.interpretation?.resolutionTasks.map((t: any) => <li key={t.id}>{t.question} <span className="muted">({t.field}{t.required ? ', required' : ''})</span></li>)}</ul>
          <h3>Review issues</h3>
          <ul>{v.interpretation?.reviewIssues.map((t: any, i: number) => <li key={i}>{t.message}</li>)}</ul>
          {v.interpretation?.warnings.length > 0 && <><h3>Importer warnings</h3><ul>{v.interpretation.warnings.map((w: string, i: number) => <li key={i}>{w}</li>)}</ul></>}
        </div>}
        {tab === 'history' && <div className="stack">
          <p className="muted">Append-only annotation log for this document ({v.history?.length ?? 0} entries, current rev {a.rev}).</p>
          {(!v.history || v.history.length === 0)
            ? <p className="muted">No manual or agent review revisions recorded for this document yet.</p>
            : <table className="compact">
              <thead><tr><th>Rev</th><th>Timestamp</th><th>Actor</th><th>Mode</th><th>Operation</th></tr></thead>
              <tbody>
                {[...v.history].reverse().map((h: any, idx: number) => <tr key={`${h.rev}-${idx}`}>
                  <td className="mono">{h.rev}</td>
                  <td className="muted mono">{h.at ? new Date(h.at).toLocaleString() : '—'}</td>
                  <td className="mono">{h.actor ? `${h.actor.type}:${h.actor.id}` : '—'}</td>
                  <td><span className={`chip ${h.mode === 'verify' ? 'v-verified' : ''}`}>{h.mode ?? '—'}</span></td>
                  <td className="ctx">
                    {h.op ? <><strong>{h.op.op}</strong> {h.op.recordId ?? h.op.id ?? h.op.kind ?? ''} {h.op.field ? `.${h.op.field}` : ''}{h.op.label ? ` → ${h.op.label}` : ''}</>
                      : Array.isArray(h.ops) ? `${h.ops.length} op(s): ${h.ops.slice(0, 3).map((o: any) => o.op).join(', ')}${h.ops.length > 3 ? '…' : ''}`
                      : '—'}
                  </td>
                </tr>)}
              </tbody>
            </table>}
        </div>}
      </section>
    </div>
  </div>;
}
