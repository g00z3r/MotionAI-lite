import { useState, type FormEvent } from 'react';
import type { ReviewOp } from '../core/schemas';
import type { SemanticItem } from '../core/semanticReview';
import {
  assessmentTypes, auditDecisions, auditTypes, clauseTypes, entityTypes, fieldsForFact, gradingTypes, observationSchema, relationTypes,
  semanticKinds, states, teachingTypes, timeRoles, type Observation, type SemanticFact, type SemanticKind,
} from '../core/semanticSchema';
import { api } from './api';

type Item = SemanticItem & { models: { task: string; label: string; baseline: string; confidence: number }[] };
type Row = { index: number; page: number; text: string; heading?: string; method: string; box?: { x: number; y: number; width: number; height: number } };
type Reference = { id: string; label: string };
type Send = (ops: ReviewOp[]) => Promise<unknown>;
const names: Record<SemanticKind,string> = {
  assessment: 'Assessments', teaching: 'Teaching', time: 'Dates and times', grading: 'Grading',
  mention: 'Entity mentions', relation: 'Relationships', audit: 'Completeness findings', coverage: 'Document coverage',
};
const readable = (text: string) => text.replaceAll('-', ' ');
const nameOf = (fact: SemanticFact | undefined) => !fact ? 'Rejected' : 'title' in fact ? fact.title : 'label' in fact ? fact.label
  : 'text' in fact ? fact.text : 'description' in fact ? fact.description : fact.kind === 'relation' ? `${readable(fact.type)} · ${fact.from} → ${fact.to}`
    : fact.kind === 'time' ? `${readable(fact.role)} · ${fact.subject}` : fact.complete ? 'Coverage complete' : 'Coverage incomplete';

function initialFact(kind: SemanticKind): SemanticFact {
  switch (kind) {
    case 'assessment': return { kind, type: 'assignment', title: '' };
    case 'teaching': return { kind, type: 'tutorial', title: '' };
    case 'time': return { kind, role: 'deadline', subject: '' };
    case 'grading': return { kind, label: '', rule: { kind: 'weighted', members: [] } };
    case 'mention': return { kind, entity: 'assessment', text: '' };
    case 'relation': return { kind, type: 'date-of', from: '', to: '' };
    case 'audit': return { kind, check: 'uncovered-row', decision: 'missing', description: '' };
    case 'coverage': return { kind, complete: false };
  }
}

function Choice({ label, value, options, change, optional = false }: {
  label: string; value?: string; options: readonly string[]; change: (s: string) => void; optional?: boolean;
}) {
  return <label>{label}<select value={value ?? ''} onChange={e => change(e.target.value)}>
    {optional && <option value="">Unspecified</option>}
    {options.map(option => <option key={option} value={option}>{readable(option)}</option>)}
  </select></label>;
}

function LinkChoice({ label, value, options, change }: { label: string; value?: string; options: Reference[]; change: (s: string) => void }) {
  return <label>{label}<select value={value ?? ''} onChange={e => change(e.target.value)}>
    <option value="">Choose a record</option>
    {options.map(option => <option key={option.id} value={option.id}>{option.label} · {option.id}</option>)}
  </select></label>;
}

function Editor({ item, kind, row, refs, onSave, close }: {
  item?: Item; kind: SemanticKind; row?: Row; refs: Reference[];
  onSave: (observation: Observation) => Promise<unknown>; close: () => void;
}) {
  const [value, setValue] = useState<Observation>(() => item?.reviewed?.observation ?? item?.candidate ?? {
    state: 'explicit', evidence: row ? [{ row: row.index }] : [], fact: initialFact(kind),
  });
  const [error, setError] = useState<string>();
  const [fieldKey, setFieldKey] = useState('');
  const [saving, setSaving] = useState(false);
  const f = value.fact;
  const field = (key: string, raw: unknown) => setValue(v => ({ ...v, fact: { ...v.fact, [key]: raw === '' ? undefined : raw } as SemanticFact }));
  const input = (label: string, key: string, current?: string | number, type = 'text') =>
    <label key={key}>{label}<input type={type} step={type === 'number' ? 'any' : undefined} value={current ?? ''} onChange={e => field(key, type === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value)}/></label>;
  const choice = (label: string, key: string, selected: string | undefined, options: readonly string[], optional = true) =>
    <Choice key={key} label={label} value={selected} options={options} optional={optional} change={v => field(key, v)}/>;
  const bool = (label: string, key: string, current?: boolean) => <label>{label}<select value={current === undefined ? '' : current ? 'yes' : 'no'}
    onChange={e => field(key,e.target.value ? e.target.value === 'yes' : undefined)}><option value="">Unspecified</option><option value="yes">Yes</option><option value="no">No</option></select></label>;
  const rule = (patch: object) => { if (f.kind === 'grading') field('rule', { ...f.rule, ...patch }); };
  const otherRefs = refs.filter(ref => ref.id !== item?.id);
  const fieldSource = value.fieldEvidence?.[fieldKey];
  const updateFieldSource = (patch: Partial<NonNullable<typeof fieldSource>>) => {
    if (!fieldKey) return;
    setValue(current => ({ ...current, fieldEvidence:{ ...current.fieldEvidence,
      [fieldKey]: {state:'explicit',evidence:[],...current.fieldEvidence?.[fieldKey],...patch} } }));
  };
  async function submit(e: FormEvent) {
    e.preventDefault();
    const checked = observationSchema.safeParse(value);
    if (!checked.success) { setError(checked.error.issues.map(i => `${i.path.join(' ')} · ${i.message}`).join('\n')); return; }
    setSaving(true);
    const result = await onSave(checked.data);
    setSaving(false);
    if (result) close();
  }
  return <form className="semantic-editor stack" onSubmit={e => void submit(e)}>
    <Choice label="Interpretation state" options={states} value={value.state} change={state => setValue({ ...value, state: state as Observation['state'] })}/>
    {f.kind === 'assessment' && <>
      {input('Title', 'title', f.title)}
      {choice('Assessment type','type',f.type,assessmentTypes,false)}
      <details><summary>Assessment characteristics</summary><div className="semantic-fields">
        {choice('Collaboration','collaboration',f.collaboration,['individual','group','mixed'])}
        {choice('Setting','setting',f.setting,['in-class','independent'])}
        {choice('Delivery','delivery',f.delivery,['in-person','online','hybrid'])}
        {choice('Timing','timing',f.timing,['synchronous','asynchronous'])}
        {choice('Submission window','submissionWindow',f.submissionWindow,['fixed','flexible'])}
        {choice('Requirement','requirement',f.requirement,['mandatory','optional'])}
        {bool('Graded','graded',f.graded)}{bool('Timed','timed',f.timed)}
        {input('Submission platform','platform',f.platform)}{input('Scope','scope',f.scope)}{input('Format','format',f.format)}
        {input('Sequence','sequence',f.sequence,'number')}{input('Opportunity count','opportunityCount',f.opportunityCount,'number')}
      </div></details>
    </>}
    {f.kind === 'teaching' && <>
      {input('Title','title',f.title)}{choice('Activity type','type',f.type,teachingTypes,false)}
      <details><summary>Offering and schedule</summary><div className="semantic-fields">
        {choice('Audience','audience',f.audience,['course','offered-section','enrolled-section'])}
        {input('Section','section',f.section)}{input('Location','location',f.location)}{bool('Optional','optional',f.optional)}
        {choice('Delivery','delivery',f.delivery,['in-person','online','hybrid'])}
        {choice('Timing','timing',f.timing,['synchronous','asynchronous'])}
        {input('Repeat every N weeks','intervalWeeks',f.intervalWeeks,'number')}
        {input('Start time','start',f.start,'time')}{input('End time','end',f.end,'time')}
        <fieldset><legend>Weekdays</legend>{['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((day,index) => <label className="check" key={day}>
          <input type="checkbox" checked={f.weekdays?.includes(index+1) ?? false} onChange={e => {
            const days = e.target.checked ? [...(f.weekdays ?? []), index+1].sort() : (f.weekdays ?? []).filter(d => d !== index+1);
            field('weekdays',days.length ? days : undefined);
          }}/>{day}</label>)}</fieldset>
        <label>Individual dates (YYYY-MM-DD, separated by spaces)<input value={f.dates?.join(' ') ?? ''} onChange={e => field('dates',e.target.value ? e.target.value.split(' ') : undefined)}/></label>
      </div></details>
    </>}
    {f.kind === 'time' && <>
      {choice('Date or time role','role',f.role,timeRoles,false)}
      <LinkChoice label="Related record" value={f.subject} options={otherRefs} change={s => field('subject',s)}/>
      <div className="semantic-fields">
        {input('Date','date',f.date,'date')}{input('Range end date','endDate',f.endDate,'date')}
        {input('Start time','start',f.start,'time')}{input('End time','end',f.end,'time')}
        {input('Duration (minutes)','durationMinutes',f.durationMinutes,'number')}{input('Academic week','academicWeek',f.academicWeek,'number')}
      </div>
      <details><summary>Relative date</summary><div className="semantic-fields">
        <LinkChoice label="Measured from" value={f.relativeTo} options={otherRefs} change={s => field('relativeTo',s)}/>
        {input('Offset in days','offsetDays',f.offsetDays,'number')}
      </div></details>
      <label>Competing dates (YYYY-MM-DD, separated by spaces)<input value={f.alternatives?.join(' ') ?? ''} onChange={e => field('alternatives',e.target.value ? e.target.value.split(' ') : undefined)}/></label>
    </>}
    {f.kind === 'grading' && <>
      {input('Policy or scheme name','label',f.label)}
      <Choice label="Rule" options={gradingTypes} value={f.rule.kind} change={kind => field('rule',
        (clauseTypes as readonly string[]).includes(kind) ? { kind, clause: '' } :
          { kind, members: [], ...(kind === 'best-of' ? { keep: 1 } : kind === 'drop-lowest' ? { drop: 1 } : kind === 'alternative' ? { selection: 'unspecified' } : {}) })}/>
      {'clause' in f.rule && <>
        <label>Source clause<textarea rows={3} value={f.rule.clause} onChange={e => rule({clause:e.target.value})}/></label>
        <label>Condition<input value={f.rule.condition ?? ''} onChange={e => rule({condition:e.target.value || undefined})}/></label>
        <LinkChoice label="Affected rule or record" value={f.rule.target} options={otherRefs} change={s => rule({target:s || undefined})}/>
      </>}
      {'keep' in f.rule && <label>Number to keep<input type="number" min={1} value={f.rule.keep} onChange={e => rule({keep:Number(e.target.value)})}/></label>}
      {'drop' in f.rule && <label>Number to drop<input type="number" min={1} value={f.rule.drop} onChange={e => rule({drop:Number(e.target.value)})}/></label>}
      {(f.rule.kind === 'best-of' || f.rule.kind === 'drop-lowest') && <label>Stated eligible count
        <input type="number" min={1} value={f.rule.expectedMembers ?? ''} onChange={e => rule({expectedMembers:e.target.value ? Number(e.target.value) : undefined})}/>
      </label>}
      {'selection' in f.rule && <Choice label="Selection" options={['highest','student-choice','unspecified']} value={f.rule.selection} change={s => rule({selection:s})}/>}
      <label>Members<select multiple size={5} value={f.rule.members ?? []} onChange={e => {
        const members = [...e.target.selectedOptions].map(o => o.value); rule({members:members.length ? members : undefined});
      }}>
        {otherRefs.map(ref => <option value={ref.id} key={ref.id}>{ref.label} · {ref.id}</option>)}
      </select></label>
    </>}
    {f.kind === 'mention' && <>
      {choice('Entity','entity',f.entity,entityTypes,false)}
      {input('Verbatim text','text',f.text)}
    </>}
    {f.kind === 'relation' && <>
      {choice('Relationship','type',f.type,relationTypes,false)}
      <LinkChoice label="From" value={f.from} options={otherRefs} change={s => field('from',s)}/>
      <LinkChoice label="To" value={f.to} options={otherRefs} change={s => field('to',s)}/>
      {f.type === 'weight-of' && <div className="semantic-fields">{input('Weight (%)','weightPercent',f.weightPercent,'number')}{input('Maximum points','points',f.points,'number')}</div>}
    </>}
    {f.kind === 'audit' && <>
      {choice('Check','check',f.check,auditTypes,false)}
      {choice('Disposition','decision',f.decision,auditDecisions,false)}
      {input('Finding','description',f.description)}
      {f.check === 'expected-count' && <div className="semantic-fields">{input('Expected','expected',f.expected,'number')}{input('Observed','observed',f.observed,'number')}</div>}
    </>}
    {f.kind === 'coverage' && <>
      <label className="check"><input type="checkbox" checked={f.complete} onChange={e => field('complete',e.target.checked)}/> I reviewed the whole source and accounted for every material item.</label>
      <label>Remaining gaps (one per line)<textarea value={f.gaps?.join('\n') ?? ''} onChange={e => field('gaps',e.target.value ? e.target.value.split('\n') : undefined)}/></label>
    </>}
    <div className="row">
      <button type="button" className="secondary" disabled={!row || value.evidence.some(e => e.row === row.index)} onClick={() => { if (row) setValue({ ...value, evidence: [...value.evidence,{ row: row.index }] }); }}>Attach selected source row</button>
      {value.evidence.map((e,i) => <button type="button" className="secondary" key={i} title={e.quote} onClick={() => setValue({ ...value, evidence: value.evidence.filter((_,n) => n !== i) })}>Row {e.row + 1} ×</button>)}
    </div>
    <label>Reason or derivation<textarea rows={2} value={value.note ?? ''} onChange={e => setValue({ ...value, note:e.target.value || undefined })}/></label>
    {kind !== 'coverage' && <details><summary>Evidence for an individual field</summary><div className="stack">
      <Choice label="Field" options={fieldsForFact(f.kind)} value={fieldKey} change={setFieldKey} optional/>
      {fieldKey && <>
        <Choice label="Field state" options={states} value={fieldSource?.state ?? value.state}
          change={state => updateFieldSource({state:state as Observation['state']})}/>
        <label>Field reasoning<textarea rows={2} value={fieldSource?.note ?? ''} onChange={e => updateFieldSource({note:e.target.value || undefined})}/></label>
        <div className="row">
          <button type="button" className="secondary" disabled={!row || fieldSource?.evidence.some(ref => ref.row === row.index)}
            onClick={() => { if (row) updateFieldSource({evidence:[...(fieldSource?.evidence ?? []),{row:row.index}]}); }}>Attach source row to field</button>
          {fieldSource?.evidence.map((ref,index) => <button type="button" className="secondary" key={index}
            onClick={() => updateFieldSource({evidence:fieldSource.evidence.filter((_,n) => n !== index)})}>Row {ref.row+1} ×</button>)}
          {fieldSource && <button type="button" className="secondary" onClick={() => setValue(current => ({ ...current,
            fieldEvidence:Object.fromEntries(Object.entries(current.fieldEvidence ?? {}).filter(([key]) => key !== fieldKey)) }))}>Clear field review</button>}
        </div>
      </>}
    </div></details>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="row"><button type="submit" disabled={saving}>Save review</button><button type="button" className="secondary" onClick={close}>Cancel</button></div>
  </form>;
}

export function Semantics({ docId, items, rows, recordRefs, selected, onEvidence, send, reload }: {
  docId: string; items: Item[]; rows: Row[]; recordRefs: Reference[]; selected?: number; onEvidence: (row: Row) => void;
  send: Send; reload: () => Promise<void>;
}) {
  const [kind, setKind] = useState<SemanticKind>('assessment');
  const [edit, setEdit] = useState<string>();
  const [page, setPage] = useState(0);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [gradeScores, setGradeScores] = useState('{}');
  const [policy, setPolicy] = useState('');
  const [scheme, setScheme] = useState('');
  const [externalActor, setExternalActor] = useState('external-ai:reviewer');
  const allRefs = new Map(recordRefs.map(ref => [ref.id,ref]));
  items.forEach(item => allRefs.set(item.id, { id: item.id, label: nameOf((item.reviewed?.observation ?? item.candidate)?.fact) }));
  const refs = [...allRefs.values()];
  const facts = items.flatMap(item => {
    const observation = item.reviewed ? item.reviewed.observation : item.candidate;
    return observation ? [{ id:item.id, fact:observation.fact }] : [];
  });
  const list = items.filter(item => (item.reviewed?.observation ?? item.candidate ?? item.proposals[0]?.observation)?.fact.kind === kind);
  const current = edit && edit !== 'new' ? items.find(i => i.id === edit) : undefined;
  const window = list.slice(page*20,page*20+20);
  const operation = (id: string, observation: Observation | null, reason?: string): ReviewOp => ({ op: 'reviewSemantic', id, observation, reason });
  async function run(action: () => Promise<void>) {
    setPending(true); setMessage(undefined);
    try { await action(); } catch (error) { setMessage((error as Error).message); }
    finally { setPending(false); }
  }
  return <section className="stack semantic-review">
    <div className="row">
      <label>Show<select value={kind} onChange={e => { setKind(e.target.value as SemanticKind); setEdit(undefined); setPage(0); setSelectedIds([]); }}>
        {semanticKinds.map(k => <option key={k} value={k}>{names[k]}</option>)}
      </select></label>
      <span className="muted">{list.filter(item => ['verified','independently-validated'].includes(item.verification)).length} of {list.length} reviewed</span>
      {kind !== 'coverage' && <button type="button" className="secondary" onClick={() => setEdit('new')}>Add item</button>}
      {!!selectedIds.length && <button type="button" disabled={pending} onClick={() => void run(async () => {
        const picked = items.filter(item => selectedIds.includes(item.id) && item.candidate);
        if (await send(picked.map(item => operation(item.id,item.candidate)))) setSelectedIds([]);
      })}>Verify selected ({selectedIds.length})</button>}
    </div>
    {edit && <Editor key={edit} item={current} kind={kind} row={selected === undefined ? undefined : rows[selected]} refs={refs}
      onSave={observation => send([operation(current?.id ?? `manual-${crypto.randomUUID()}`,observation)])} close={() => setEdit(undefined)}/>}
    {!list.length && <p className="muted">No candidate items in this category.</p>}
    {window.map(item => {
      const observation = item.reviewed ? item.reviewed.observation : item.candidate;
      const fact = observation?.fact;
      return <article className="record" key={item.id}>
        <div className="row">
          {item.candidate && !item.reviewed && kind !== 'coverage' && <input aria-label={`Select ${nameOf(fact)}`} type="checkbox" checked={selectedIds.includes(item.id)}
            onChange={e => setSelectedIds(e.target.checked ? [...selectedIds,item.id] : selectedIds.filter(id => id !== item.id))}/>}
          <strong>{nameOf(fact)}</strong><span className="chip">{readable(item.verification)}</span>
          {!!item.proposals.length && <span className="chip warn">{item.proposals.length} proposal{item.proposals.length > 1 ? 's' : ''}</span>}
        </div>
        <p className="muted">{item.id} · {observation ? readable(observation.state) : item.reviewed?.reason}
          {fact && 'type' in fact && ` · ${readable(fact.type)}`}
          {fact?.kind === 'time' && (fact.date || fact.alternatives) && ` · ${fact.date ?? fact.alternatives?.join(' / ')}`}
          {fact?.kind === 'grading' && ` · ${'clause' in fact.rule ? 'Requires manual calculation' : readable(fact.rule.kind)}`}
          {fact?.kind === 'audit' && ` · ${readable(fact.decision)}`}</p>
        {fact?.kind === 'relation' && fact.type === 'weight-of' && <p>{fact.weightPercent !== undefined ? `${fact.weightPercent}%` : fact.points !== undefined ? `${fact.points} points` : 'Contribution needs review'} · {allRefs.get(fact.to)?.label ?? fact.to}</p>}
        {fact?.kind === 'assessment' && facts.flatMap(({id,fact:link}) => link.kind === 'relation' && link.type === 'weight-of' && link.from === item.id
          ? [<p key={id} className="muted">{allRefs.get(link.to)?.label ?? link.to} · {link.weightPercent !== undefined ? `${link.weightPercent}%` : `${link.points ?? 'Unresolved'} points`}</p>]
          : []).slice(0,8)}
        {fact?.kind === 'grading' && 'clause' in fact.rule && <p>{fact.rule.clause}</p>}
        {observation?.evidence.map((e,i) => {
          const row = rows[e.row];
          const saved = item.reviewed?.source?.find(ref => ref.rowIndex === e.row);
          if (saved && row?.text.slice(0,6000) !== saved.text) return <p className="muted" key={i}>Reviewed excerpt on page {saved.page} · {saved.text}</p>;
          return row && <button key={i} type="button" className="excerpt" onClick={() => onEvidence(row)}>
            <span className="mono">p. {row.page} · row {e.row + 1}</span> {e.quote ?? row.text.slice(0,250)}</button>;
        })}
        {!!item.models.length && <p className="muted">{item.models.map(m => `${m.task} model: ${m.label} (${Math.round(m.confidence * 100)}%)`).join(' · ')}</p>}
        <div className="row">
          {observation && kind !== 'coverage' && <button type="button" disabled={pending} className="secondary" onClick={() => void run(async()=>{ await send([operation(item.id,observation)]); })}>Verify</button>}
          <button type="button" className="secondary" onClick={() => setEdit(item.id)}>Edit</button>
          {item.candidate && observation && kind !== 'coverage' && <button type="button" className="secondary" onClick={() => {
            const reason = prompt('Why should this candidate be rejected?'); if (reason) void run(async()=>{ await send([operation(item.id,null,reason)]); });
          }}>Reject</button>}
        </div>
        {item.reviewed && <details><summary>Original and reviewed interpretation</summary><pre className="log">{JSON.stringify({ original:item.original, reviewed:item.reviewed.observation },null,2)}</pre></details>}
        {item.proposals.map(proposal => <details key={`${proposal.actor.type}:${proposal.actor.id}`}>
          <summary>Proposal from {proposal.actor.id}{JSON.stringify(proposal.observation) !== JSON.stringify(observation) ? ' · differs' : ''}</summary>
          <pre className="log">{JSON.stringify(proposal.observation ?? { rejection: proposal.reason },null,2)}</pre>
          <div className="row">
            <button type="button" className="secondary" onClick={() => void run(async()=>{ await send([operation(item.id,proposal.observation,proposal.reason)]); })}>Verify proposal</button>
            <button type="button" className="secondary" onClick={() => {
              const reason = prompt('Why are you dismissing this proposal?'); if (reason) void run(async()=>{ await send([{ op:'dismissSemanticProposal',id:item.id,actor:proposal.actor,reason }]); });
            }}>Dismiss proposal</button>
          </div>
        </details>)}
      </article>;
    })}
    {list.length > 20 && <div className="row">
      <button type="button" className="secondary" disabled={!page} onClick={() => setPage(page-1)}>Previous</button>
      <span>{page+1} / {Math.ceil(list.length/20)}</span>
      <button type="button" className="secondary" disabled={(page+1)*20 >= list.length} onClick={() => setPage(page+1)}>Next</button>
    </div>}
    {kind === 'grading' && <details><summary>Check a grading scenario</summary><div className="stack">
      <LinkChoice label="Grading policy" options={list.map(item => ({ id:item.id,label:nameOf((item.reviewed?.observation ?? item.candidate)?.fact) }))} value={policy} change={setPolicy}/>
      <LinkChoice label="Selected scheme, if applicable" options={list.filter(item => item.id !== policy).map(item => ({ id:item.id,label:nameOf((item.reviewed?.observation ?? item.candidate)?.fact) }))} value={scheme} change={setScheme}/>
      <label>Percentage scores by assessment ID (JSON)<textarea value={gradeScores} onChange={e => setGradeScores(e.target.value)}/></label>
      <button type="button" disabled={!policy || pending} onClick={() => void run(async () => {
        const result = await api(`/documents/${docId}/semantic/grade`, { scenario:{ policy, selected:scheme || undefined, scores:JSON.parse(gradeScores) } });
        setMessage(result.executable ? `${result.percent.toFixed(2)}%${result.activeScheme ? ` · ${result.activeScheme}` : ''}` : result.reason);
      })}>Calculate scenario</button>
    </div></details>}
    <details><summary>External review</summary><div className="stack">
      <div className="row">{[false,true].map(whole => <button key={String(whole)} type="button" className="secondary" disabled={pending}
        onClick={() => void run(async () => {
          const bundle = await api(`/documents/${docId}/semantic/export`, whole ? { whole } : { kind, offset:page*20,limit:20 });
          const url = URL.createObjectURL(new Blob([JSON.stringify(bundle,null,2)],{type:'application/json'}));
          const link = document.createElement('a'); link.href = url; link.download = `${docId}-semantic-review.json`; link.click();
          setTimeout(() => URL.revokeObjectURL(url),1000);
        })}>{whole ? 'Export whole document' : 'Export this page'}</button>)}</div>
      <label>External reviewer<input value={externalActor} onChange={e => setExternalActor(e.target.value)}/></label>
      <label>Import response file<input type="file" accept=".json,.jsonl,application/json" disabled={pending} onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) void run(async () => {
          const response = await api('/semantic/import',{ actor:externalActor,content:await file.text() });
          const errors = response.results.flatMap((r: {error?: string}) => r.error ? [r.error] : []);
          setMessage(errors.join(' · ') || 'Proposals imported. Verify each against the source.');
          await reload();
        });
      }}/></label>
    </div></details>
    {message && <p role="status">{message}</p>}
  </section>;
}
