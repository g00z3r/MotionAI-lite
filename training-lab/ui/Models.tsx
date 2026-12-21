import { useState } from 'react';
import { api, pct, useApi } from './api';
import { ClassTable } from './Evaluation';

export function Models() {
  const models = useApi('/models');
  const overview = useApi('/overview');
  const [detail, setDetail] = useState<any>();
  const [gate, setGate] = useState<any>();
  const [compare, setCompare] = useState<{ a?: string; b?: string; result?: any }>({});
  const [message, setMessage] = useState<string>();
  const all: any[] = models.data?.models ?? [];
  const tasks = [...new Set(all.map(m => m.task))];
  const overviewByTask = new Map<string, any>((overview.data?.models?.tasks ?? []).map((t: any) => [t.task, t]));
  const open = async (m: any) => { setGate(undefined); setMessage(undefined); setDetail(await api(`/models/${m.task}/${m.version}`)); };
  async function doPromote(force = false) {
    const reason = force ? prompt('Why promote despite the failed gate?') : undefined;
    if (force && !reason) return;
    try {
      const r = await api(`/models/${detail.task}/${detail.modelVersion}/promote`, { force, reason });
      setGate(r.gate); setMessage(r.promoted ? 'Promoted. The previous champion is retained for rollback. The production importer is unchanged.' : 'Not promoted: the gate failed.');
      await models.reload();
    } catch (e) { setMessage((e as Error).message); }
  }
  return <div className="stack">
    {tasks.length === 0 && <section className="panel empty-state"><h2>No models yet</h2><p>Build a dataset and train a model in Training.</p></section>}
    {tasks.map(task => {
      const list = all.filter(m => m.task === task);
      const history = models.data?.history?.[task]?.history ?? [];
      const taskSummary = overviewByTask.get(task);
      return <section key={task} className="panel">
        <div className="section-head">
          <div className="row">
            <h2>{task}</h2>
            {taskSummary?.promotionStatus === 'champion' && <span className="chip v-verified">Champion promoted (Lab-only)</span>}
            {taskSummary?.promotionStatus === 'rejected' && <span className="chip warn">Latest candidate rejected</span>}
            {taskSummary?.promotionStatus === 'eligible' && <span className="chip busy">Eligible for promotion</span>}
          </div>
          <div className="row">
            <span className="muted">Champion: <span className="mono">{models.data?.champions?.[task] ?? 'none (interpreter only)'}</span></span>
            {models.data?.champions?.[task] && <button type="button" className="secondary small" onClick={async () => { const reason = prompt('Reason for rolling back?') ?? undefined; try { await api(`/models/${task}/rollback`, { reason }); await models.reload(); await overview.reload(); } catch (e) { setMessage((e as Error).message); } }}>Roll back</button>}
          </div>
        </div>
        {taskSummary?.rejectionReasons?.length > 0 && <div className="warn-box">
          <strong>Why latest model ({taskSummary.latestModel?.version}) was not promoted:</strong>
          <ul>{taskSummary.rejectionReasons.map((r: string, i: number) => <li key={i}>{r}</li>)}</ul>
        </div>}
        <table className="compact">
          <thead><tr><th>Version</th><th>Validation macro-F1</th><th>Interpreter</th><th>Accuracy</th><th>Features</th><th>Dataset</th><th/></tr></thead>
          <tbody>{list.map(m => <tr key={m.version}>
            <td className="mono">{m.version} {m.champion && <span className="chip v-verified">champion</span>}{m.previous && <span className="chip">previous</span>}{m.stale && <span className="chip warn">outdated features</span>}</td>
            <td>{pct(m.validationMacroF1)}</td><td>{pct(m.baselineMacroF1)}</td><td>{pct(m.validationAccuracy)}</td><td>{m.features}</td><td className="mono">{m.datasetVersion}</td>
            <td className="row"><button type="button" className="secondary small" onClick={() => void open(m)}>Inspect</button>
              <label className="check"><input type="radio" name={`a-${task}`} onChange={() => setCompare({ ...compare, a: m.version, result: undefined })}/>A</label>
              <label className="check"><input type="radio" name={`b-${task}`} onChange={() => setCompare({ ...compare, b: m.version, result: undefined })}/>B</label></td>
          </tr>)}</tbody>
        </table>
        {compare.a && compare.b && list.some(m => m.version === compare.a) && <button type="button" className="secondary small" onClick={async () => setCompare({ ...compare, result: await api(`/models/${task}/compare/${compare.a}/${compare.b}`) })}>Compare A and B on the latest validation data</button>}
        {compare.result?.task === task && <table className="compact">
          <thead><tr><th>Label</th><th>A recall</th><th>B recall</th><th>Interpreter recall</th></tr></thead>
          <tbody>{compare.result.perClass.map((row: any) => <tr key={row.label}><td>{row.label}</td><td>{pct(row[compare.a!]?.recall)}</td><td>{pct(row[compare.b!]?.recall)}</td><td>{pct(row.baseline?.recall)}</td></tr>)}
            <tr className="total"><td>Macro-F1</td><td>{pct(compare.result.summary[compare.a!].macroF1)}</td><td>{pct(compare.result.summary[compare.b!].macroF1)}</td><td>{pct(compare.result.summary.baseline.macroF1)}</td></tr></tbody></table>}
        <details><summary>History ({history.length})</summary><ul className="history">{[...history].reverse().slice(0, 30).map((h: any, i: number) => <li key={i}><span className="mono">{h.at.slice(0, 19).replace('T', ' ')}</span> {h.action} <span className="mono">{h.version}</span> {h.actor ? `by ${h.actor}` : ''} <span className="muted">{h.detail}</span></li>)}</ul></details>
      </section>;
    })}
    {detail && <section className="panel">
      <div className="section-head"><h2 className="mono">{detail.modelVersion}</h2>
        <div className="row">
          <button type="button" className="secondary" onClick={async () => setGate(await api(`/models/${detail.task}/${detail.modelVersion}/gate`))}>Check promotion gate</button>
          <button type="button" onClick={() => void doPromote(false)}>Promote</button>
          <a className="button secondary" href={`/api/models/${detail.task}/${detail.modelVersion}/export`}>Export</a>
        </div></div>
      <p className="muted">Dataset {detail.datasetVersion} · C = {detail.hyperparameters.C} · {detail.features} features · trained {new Date(detail.trainedAt).toLocaleString()} from {detail.codeCommit} · weights {detail.weightsHash.slice(0, 12)}</p>
      {message && <p role="status">{message}</p>}
      {gate && <div className={gate.passed ? 'success' : 'warn-box'}>
        <p><strong>{gate.passed ? 'Gate passed' : 'Gate failed'}</strong></p>
        <ul>{gate.checks.map((c: any) => <li key={c.check}>{c.passed ? '✓' : '✗'} {c.check} <span className="muted">— {c.detail}</span></li>)}</ul>
        {!gate.passed && <button type="button" className="secondary small" onClick={() => void doPromote(true)}>Promote anyway (records a reason)</button>}
      </div>}
      {detail.metrics.validation && <ClassTable model={detail.metrics.validation.model} baseline={detail.metrics.validation.baseline}/>}
      <h3>What it relies on (strongest features per label)</h3>
      <div className="features">{Object.entries(detail.topFeatures).map(([label, features]: [string, any]) => <div key={label}><strong>{label}</strong><ul>{features.map((f: string) => <li key={f} className="mono">{f}</li>)}</ul></div>)}</div>
    </section>}
  </div>;
}
