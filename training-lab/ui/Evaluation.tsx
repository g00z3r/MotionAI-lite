import { useCallback, useState } from 'react';
import { api, pct, useApi, useJob } from './api';
import { JobLog } from './Training';

export function ClassTable({ model, baseline, modelName = 'Model' }: { model: any; baseline: any; modelName?: string }) {
  const labels = [...new Set([...Object.keys(model.perClass), ...Object.keys(baseline.perClass)])];
  return <table className="compact">
    <thead><tr><th>Label</th><th>Support</th><th>{modelName} precision</th><th>{modelName} recall</th><th>Interpreter precision</th><th>Interpreter recall</th></tr></thead>
    <tbody>
      {labels.map(l => <tr key={l}><td>{l}</td><td>{model.perClass[l]?.support ?? baseline.perClass[l]?.support}</td>
        <td>{pct(model.perClass[l]?.precision)}</td><td>{pct(model.perClass[l]?.recall)}</td><td>{pct(baseline.perClass[l]?.precision)}</td><td>{pct(baseline.perClass[l]?.recall)}</td></tr>)}
      <tr className="total"><td>Macro-F1 / accuracy</td><td>{model.examples}</td><td colSpan={2}>{pct(model.macroF1)} / {pct(model.accuracy)}</td><td colSpan={2}>{pct(baseline.macroF1)} / {pct(baseline.accuracy)}</td></tr>
    </tbody>
  </table>;
}

function InterpreterRun({ run }: { run: any }) {
  const rows: [string, string, string][] = [
    ['Records found (recall)', pct(run.records.recall), `${run.records.matched} of ${run.records.gold}`],
    ['Records correct (precision)', pct(run.records.precision), `${run.records.fabricatedOrDuplicate} fabricated or duplicate`],
    ['Missing records', String(run.records.missing), 'omitted by the interpreter'],
    ['Field precision / recall', `${pct(run.fields.micro.precision)} / ${pct(run.fields.micro.recall)}`, `${run.fields.micro.tp} correct values`],
    ['Deadlines', pct(run.deadlines.accuracy), `${run.deadlines.checked} checked`],
    ['Release dates', pct(run.releaseDates.accuracy), `${run.releaseDates.checked} checked · ${run.releaseDates.releaseReportedAsDeadline} reported as deadlines`],
    ['Assessment relationships', pct(run.relationships.accuracy), `${run.relationships.checked} checked`],
    ['Grading policy', pct(run.gradingPolicy.accuracy), `${run.gradingPolicy.checked} documents`],
    ['Unsupported values', pct(run.unsupportedValues.rate), `${run.unsupportedValues.count} of ${run.unsupportedValues.checked} not found in their evidence`],
    ['Unnecessary student questions', pct(run.reviewQuestions.rate), `${run.reviewQuestions.unnecessary} of ${run.reviewQuestions.total}`],
    ['Complete-document correctness', pct(run.completeDocumentCorrectness.rate), `${run.completeDocumentCorrectness.correct} of ${run.completeDocumentCorrectness.of} documents`],
    ['Latency (median / max)', `${run.performance.medianMs ?? '—'} / ${run.performance.maxMs ?? '—'} ms`, `peak memory ${run.performance.peakRssMb} MB`],
  ];
  return <div className="stack">
    <p className="coverage">Based on <strong>{run.coverage.fullyReviewedInSplit}</strong> fully reviewed document(s) of {run.coverage.documentsInSplit} in the {run.split} split ({run.coverage.documentsInDataset} in the dataset). {run.coverage.note}</p>
    <table className="compact"><tbody>{rows.map(([k, v, d]) => <tr key={k}><th>{k}</th><td><strong>{v}</strong></td><td className="muted">{d}</td></tr>)}</tbody></table>
    <h3>Per document</h3>
    <table className="compact"><thead><tr><th>Document</th><th>Correct</th><th>Missing</th><th>Fabricated</th><th>Field errors</th><th>ms</th></tr></thead>
      <tbody>{run.perDocument.map((d: any) => <tr key={d.docId}><td className="mono">{d.docId}</td><td>{d.correct ? 'Yes' : 'No'}</td>
        <td title={d.missingTitles.join('\n')}>{d.missing}</td><td title={d.fabricatedTitles.join('\n')}>{d.fabricated}</td><td>{d.fieldErrors}</td><td>{d.milliseconds}</td></tr>)}</tbody></table>
  </div>;
}

export function Evaluation() {
  const runs = useApi('/evaluations');
  const models = useApi('/models');
  const [selected, setSelected] = useState<any>();
  const [split, setSplit] = useState('validation');
  const done = useCallback(async (job: any) => { await runs.reload(); if (job.result) setSelected(job.result); }, [runs.reload]);
  const [job, setJob] = useJob(done);
  const champions = models.data?.champions ?? {};
  const start = async (body: object) => {
    if (split === 'test' && !window.confirm('Evaluate on the held-out test split? Use it only for a final measurement; this look is recorded.')) return;
    setJob(await api('/jobs/evaluate', { split, ...body }));
  };
  return <div className="stack">
    <section className="panel">
      <div className="section-head"><h2>Evaluate</h2><p className="muted">Validation is the default. The test split is held out; each look at it is recorded.</p></div>
      <div className="row">
        <label>Split<select value={split} onChange={e => setSplit(e.target.value)}><option value="validation">Validation</option><option value="test">Test (held out)</option></select></label>
        <button type="button" disabled={job?.status === 'running'} onClick={() => void start({ kind: 'interpreter' })}>Evaluate the interpreter</button>
        <button type="button" className="secondary" disabled={job?.status === 'running'} onClick={() => void start({ kind: 'semantic-audit' })}>Evaluate completeness audit</button>
        {Object.entries(champions as Record<string, string | null>).map(([task, version]) => version && <button key={task} type="button" className="secondary" disabled={job?.status === 'running'} onClick={() => void start({ kind: 'model', task, model: version })}>Evaluate {task} champion</button>)}
      </div>
      <JobLog job={job?.status === 'done' ? undefined : job}/>
    </section>
    <div className="eval-grid">
      <section className="panel">
        <h2>Runs</h2>
        <ul className="runs">{runs.data?.map((r: any) => <li key={r.id}><button type="button" className={selected?.id === r.id ? 'active' : ''} onClick={async () => setSelected(await api(`/evaluations/${r.id}`))}>
          <span>{r.kind}</span><span className="muted">{r.split}{r.testPeeks ? ` · test look #${r.testPeeks}` : ''} · {new Date(r.at).toLocaleString()}</span></button></li>)}</ul>
      </section>
      <section className="panel">
        {!selected && <p className="muted">Choose a run.</p>}
        {selected?.kind === 'interpreter' && <><h2>{selected.interpreter} · {selected.split}</h2><InterpreterRun run={selected}/></>}
        {selected?.kind === 'semantic-audit' && <>
          <h2>Completeness audit · {selected.split}</h2>
          <p>Existing questions surfaced {selected.totals.baselineFlagged} of {selected.totals.missedRecords} verified gaps. The audit surfaced {selected.totals.auditFlagged} and raised {selected.totals.auditPrompts} findings across {selected.legacyGoldDocuments ?? selected.documents.length} documents with baseline gold records.</p>
          <p>{selected.totals.verifiedAudit} findings independently reviewed · {selected.totals.falseAlarms} false alarms · {selected.totals.completeSemanticReviews} documents with verified semantic coverage.</p>
          <table className="compact"><thead><tr><th>Document</th><th>Verified omission</th><th>Audit cue</th></tr></thead>
            <tbody>{selected.documents.flatMap((doc: any) => doc.missed.map((item: any, i: number) =>
              <tr key={`${doc.id}-${i}`}><td>{doc.course ?? doc.id}</td><td>{item.title ?? item.kind}</td><td>{item.auditFlagged ? 'Found' : 'Missed'}</td></tr>))}</tbody>
          </table>
          <p className="muted">{selected.note}</p>
        </>}
        {selected?.kind?.startsWith('model') && <>
          <h2>{selected.model} · {selected.split}</h2>
          <p className="muted">Dataset {selected.datasetVersion} · {selected.documents} documents · {selected.performance.perExampleMs} ms per prediction · {selected.performance.artifactFeatures} features</p>
          <ClassTable model={selected.modelMetrics} baseline={selected.baselineMetrics}/>
          <h3>Disagreements</h3>
          <table className="compact"><thead><tr><th>Gold</th><th>Model</th><th>Interpreter</th><th>Text</th></tr></thead>
            <tbody>{selected.errors.slice(0, 30).map((e: any) => <tr key={e.id}><td>{e.gold}</td><td className={e.model === e.gold ? 'ok' : 'bad'}>{e.model}</td><td className={e.baseline === e.gold ? 'ok' : 'bad'}>{e.baseline}</td><td className="ctx">{e.text}</td></tr>)}</tbody></table>
        </>}
      </section>
    </div>
  </div>;
}
