import { useCallback, useState } from 'react';
import { api, pct, useApi, useJob } from './api';

const taskInfo: Record<string, string> = {
  'date-role': 'Is a date a deadline, a release date, a teaching-schedule date or something else?',
  'section-kind': 'Which kind of academic section is each heading block?',
  'entity-kind': 'What does this source mention refer to?',
  'assessment-type': 'Which academic obligation does this record describe?',
  'teaching-type': 'Which kind of teaching activity does this record describe?',
  'grading-kind': 'Which grading rule does this passage describe?',
  'relationship-kind': 'How do these two source-backed items relate?',
  reconciliation: 'Do two mentions refer to the same obligation?',
  completeness: 'Does this audit cue indicate missing information?',
};

export function JobLog({ job }: { job: any }) {
  if (!job) return null;
  const last = [...(job.log ?? [])].reverse().find((l: any) => l.percent !== undefined);
  return <div className="job">
    <div className="row"><strong>{job.kind}</strong><span className={`chip ${job.status === 'failed' ? 'warn' : job.status === 'running' ? 'busy' : ''}`}>{job.status}</span></div>
    {job.status === 'running' && <progress max={100} value={last?.percent ?? 0} aria-label="Progress"/>}
    <pre className="log">{(job.log ?? []).slice(-8).map((l: any) => l.detail ? `${l.stage}: ${l.detail}` : l.stderr ?? l.text ?? JSON.stringify(l)).join('\n')}</pre>
    {job.error && <p className="error">{job.error.message}</p>}
  </div>;
}

export function Training() {
  const datasets = useApi('/datasets');
  const models = useApi('/models');
  const [policy, setPolicy] = useState({ minVerification: 'verified', requireHuman: false });
  const [building, setBuilding] = useState(false);
  const [message, setMessage] = useState<string>();
  const done = useCallback(() => { void models.reload(); }, [models.reload]);
  const [job, setJob] = useJob(done);
  const latest = datasets.data?.datasets?.[0];
  const splits = datasets.data?.splits;
  async function build() {
    setBuilding(true); setMessage(undefined);
    try { const r = await api('/datasets', policy); setMessage(r.created ? `Saved dataset ${r.manifest.version}.` : `No changes since ${r.manifest.version}; the existing version was kept.`); await datasets.reload(); }
    catch (e) { setMessage((e as Error).message); }
    finally { setBuilding(false); }
  }
  return <div className="stack">
    <section className="panel">
      <div className="section-head"><h2>Dataset</h2><p className="muted">A dataset is an immutable snapshot of reviewed labels. Identical labels produce the identical version.</p></div>
      <div className="row">
        <label>Include labels that are
          <select value={policy.minVerification} onChange={e => setPolicy({ ...policy, minVerification: e.target.value })}>
            <option value="verified">verified (or better)</option><option value="independently-validated">independently validated only</option>
          </select></label>
        <label className="check"><input type="checkbox" checked={policy.requireHuman} onChange={e => setPolicy({ ...policy, requireHuman: e.target.checked })}/> Require a human reviewer</label>
        <button type="button" disabled={building} onClick={() => void build()}>{building ? 'Building…' : 'Save dataset version'}</button>
      </div>
      {message && <p role="status">{message}</p>}
      {latest && <div className="dataset">
        <p><strong className="mono">{latest.version}</strong> <span className="muted">· {new Date(latest.createdAt).toLocaleString()} · {latest.documents.length} documents ({latest.documents.filter((d: any) => d.usableForDocumentEval).length} fully reviewed)</span></p>
        <table className="compact">
          <thead><tr><th>Task</th><th>Train</th><th>Validation</th><th>Test (held out)</th></tr></thead>
          <tbody>{Object.entries(latest.counts).map(([task, bySplit]: [string, any]) => <tr key={task}><td>{task}</td>
            {(['train', 'validation', 'test'] as const).map(s => <td key={s}>{Object.values(bySplit[s] ?? {}).reduce((a: number, b: any) => a + b, 0)}
              <span className="block muted">{Object.entries(bySplit[s] ?? {}).map(([l, n]) => `${l} ${n}`).join(' · ')}</span></td>)}</tr>)}</tbody>
        </table>
        <p className="muted">Label sources: {Object.entries(latest.verificationMix).map(([k, n]) => `${k} ${n}`).join(' · ') || 'none'}. Reviewers: {Object.entries(latest.actorMix).map(([k, n]) => `${k} ${n}`).join(' · ') || 'none'}.</p>
      </div>}
      {splits && <p className={splits.ok ? 'muted' : 'error'}>Splits: {splits.counts.train} train · {splits.counts.validation} validation · {splits.counts.test} test documents. {splits.ok ? 'No related documents cross splits.' : `${splits.leaks.length} related document pair(s) cross splits; run \`lab splits check\`.`}</p>}
      {(datasets.data?.datasets?.length ?? 0) > 1 && <details>
        <summary>All dataset snapshots ({datasets.data.datasets.length})</summary>
        <table className="compact">
          <thead><tr><th>Version</th><th>Created</th><th>Docs</th><th>Train</th><th>Validation</th><th>Test</th></tr></thead>
          <tbody>{[...datasets.data.datasets].reverse().map((ds: any) => {
            const sumSplit = (s: string) => Object.values(ds.counts ?? {}).reduce((acc: number, taskCounts: any) => acc + Object.values(taskCounts?.[s] ?? {}).reduce((a: number, b: any) => a + Number(b), 0), 0);
            return <tr key={ds.version}>
              <td className="mono">{ds.version}{ds.version === latest?.version && <span className="chip v-verified"> latest</span>}</td>
              <td className="muted">{new Date(ds.createdAt).toLocaleString()}</td>
              <td>{ds.documents.length}</td>
              <td>{sumSplit('train')}</td>
              <td>{sumSplit('validation')}</td>
              <td>{sumSplit('test')}</td>
            </tr>;
          })}</tbody>
        </table>
      </details>}
    </section>
    <section className="panel">
      <div className="section-head"><h2>Train a model</h2><p className="muted">Trains on the train split, picks regularization on validation, and saves a versioned artifact. Training never deploys a model.</p></div>
      <button type="button" className="secondary" disabled={job?.status === 'running'} onClick={async () => {
        try { setJob(await api('/jobs/train',{all:true,datasetVersion:latest?.version})); }
        catch (e) { setMessage((e as Error).message); }
      }}>Train and evaluate all tasks</button>
      <div className="tasks">
        {Object.entries(taskInfo).map(([task, text]) => <div key={task} className="task-card">
          <h3>{task}</h3><p className="muted">{text}</p>
          <button type="button" disabled={job?.status === 'running' || !latest} onClick={async () => { try { setJob(await api('/jobs/train', { task, datasetVersion: latest?.version })); } catch (e) { setMessage((e as Error).message); } }}>Train model</button>
        </div>)}
      </div>
      <JobLog job={job}/>
      {job?.status === 'done' && job.result?.results && <ul>{job.result.results.map((result: any) =>
        <li key={result.task}>{result.task} · {result.status === 'trained' ? result.version : result.reason}</li>)}</ul>}
      {job?.status === 'done' && job.result?.modelVersion && <div className="result">
        <p><strong className="mono">{job.result.modelVersion}</strong>{job.result.reused ? ' (identical to an existing model)' : ''} · C = {job.result.C}</p>
        {job.result.metrics.validation
          ? <p>Validation macro-F1 <strong>{pct(job.result.metrics.validation.model.macroF1)}</strong> vs interpreter baseline {pct(job.result.metrics.validation.baseline.macroF1)}
            {job.result.metrics.validation.decisionStump && ` · one-split tree ${pct(job.result.metrics.validation.decisionStump.macroF1)}`} · accuracy {pct(job.result.metrics.validation.model.accuracy)} on {job.result.metrics.validation.model.examples} examples</p>
          : <p className="muted">No validation examples yet; review documents in the validation split.</p>}
      </div>}
    </section>
    <section className="panel">
      <h2>Trained models</h2>
      <table className="compact">
        <thead><tr><th>Model</th><th>Dataset</th><th>Validation macro-F1</th><th>Baseline</th><th>Trained</th></tr></thead>
        <tbody>{models.data?.models.map((m: any) => <tr key={m.version}><td className="mono">{m.version}{m.champion && <span className="chip v-verified">champion</span>}</td><td className="mono">{m.datasetVersion}</td>
          <td>{pct(m.validationMacroF1)}</td><td>{pct(m.baselineMacroF1)}</td><td>{new Date(m.trainedAt).toLocaleString()}</td></tr>)}</tbody>
      </table>
    </section>
  </div>;
}
