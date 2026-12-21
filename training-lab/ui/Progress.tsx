import { useState } from 'react';
import { pct, useApi } from './api';

const liftText = (lift: number | null | undefined) => {
  if (lift === null || lift === undefined) return '—';
  const sign = lift > 0 ? '+' : '';
  return `${sign}${(lift * 100).toFixed(1)} pts`;
};

const statusBadge = (status: string) => {
  if (status === 'champion') return <span className="chip v-verified">Champion</span>;
  if (status === 'eligible') return <span className="chip busy">Eligible (not promoted)</span>;
  if (status === 'rejected') return <span className="chip warn">Gate rejected</span>;
  return <span className="chip">No model</span>;
};

const outcomeBadge = (outcome: string) => {
  if (outcome === 'kept') return <span className="chip v-verified">kept</span>;
  if (outcome === 'reverted') return <span className="chip warn">reverted</span>;
  if (outcome === 'baseline') return <span className="chip">baseline</span>;
  return <span className="chip busy">{outcome}</span>;
};

export function Progress({ onNavigate }: { onNavigate: (area: 'Corpus' | 'Review' | 'Training' | 'Evaluation' | 'Models') => void }) {
  const overview = useApi('/overview');
  const [selectedTask, setSelectedTask] = useState<string>('all');
  const [refreshing, setRefreshing] = useState(false);

  const data = overview.data;
  async function refresh() {
    setRefreshing(true);
    try {
      const res = await fetch('/api/overview?fresh=1');
      const payload = await res.json();
      if (payload.ok) overview.setData(payload.result);
    } finally {
      setRefreshing(false);
    }
  }

  if (overview.error) return <section className="panel"><p className="error">{overview.error}</p></section>;
  if (!data) return <section className="panel"><p role="status">Loading canonical Training Lab overview…</p></section>;

  const { store, corpus, annotations, datasets, models, experiments, evaluationDiscipline, recommendations } = data;
  const maxExamples = Math.max(1, ...(datasets.growth ?? []).map((d: any) => d.totalExamples));
  const tasksToPlot = selectedTask === 'all' ? models.tasks : models.tasks.filter((t: any) => t.task === selectedTask);

  return <div className="stack">
    <section className="panel store-banner">
      <div className="section-head">
        <div>
          <h2>Active Training Lab Store</h2>
          <p className="mono store-path">{store.path}</p>
        </div>
        <div className="row">
          <span className={`chip ${store.isCanonicalDefault ? 'v-verified' : 'warn'}`}>
            {store.isCanonicalDefault ? 'Canonical store' : 'Custom LAB_DIR override'}
          </span>
          <span className="chip">Lab-only · isolated from production</span>
          <span className="chip">Test peeks: {evaluationDiscipline.testPeeks}</span>
          <button type="button" className="secondary small" disabled={refreshing} onClick={() => void refresh()}>
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>
      {!store.isCanonicalDefault && <p className="warn-box">
        This session is connected to a non-default store. The canonical active store is <span className="mono">{store.canonicalDefault}</span>.
      </p>}
    </section>

    <section className="kpi-grid" aria-label="Training Lab key metrics">
      <article className="panel kpi-card">
        <span className="kpi-label">Corpus Size</span>
        <strong className="kpi-value">{corpus.totalDocuments.toLocaleString()}</strong>
        <p className="muted">
          <strong>{corpus.uniqueSyllabi.toLocaleString()}</strong> unique syllabi
          {corpus.redundantClones > 0 ? ` (${corpus.redundantClones} redundant clones)` : ''}
        </p>
        <p className="muted kpi-sub">Splits: {corpus.splits.train} train · {corpus.splits.validation} val · {corpus.splits.test} locked test</p>
      </article>

      <article className="panel kpi-card">
        <span className="kpi-label">Document Review</span>
        <strong className="kpi-value">{corpus.reviewedDocuments.toLocaleString()} <span className="kpi-denom">/ {corpus.totalDocuments}</span></strong>
        <p className="muted">
          <strong>{corpus.unreviewedDocuments.toLocaleString()}</strong> unreviewed ({corpus.byStatus.complete ?? 0} complete · {corpus.byStatus['in-progress'] ?? 0} in progress)
        </p>
        <p className="muted kpi-sub">Usable unreviewed: {corpus.usableUnreviewed.train} train · {corpus.usableUnreviewed.validation} val</p>
      </article>

      <article className="panel kpi-card">
        <span className="kpi-label">Annotations</span>
        <strong className="kpi-value">{annotations.totalLogEntries.toLocaleString()}</strong>
        <p className="muted">
          log entries across {annotations.documentsWithHistory} docs · <strong>{annotations.totalVerifiedAnnotations.toLocaleString()}</strong> verified items
        </p>
        <p className="muted kpi-sub">{annotations.verifiedRecords} records · {annotations.verifiedDateMentions} dates · {annotations.verifiedSections} sections · {annotations.verifiedSemanticItems} semantic</p>
      </article>

      <article className="panel kpi-card">
        <span className="kpi-label">Training Examples</span>
        <strong className="kpi-value">{datasets.latest ? datasets.latest.totalExamples.toLocaleString() : '0'}</strong>
        <p className="muted">
          {datasets.latest
            ? <><strong>{datasets.latest.trainExamples.toLocaleString()}</strong> train · <strong>{datasets.latest.validationExamples.toLocaleString()}</strong> val · <strong>{datasets.latest.testExamples}</strong> test</>
            : 'No dataset built yet'}
        </p>
        <p className="muted kpi-sub">{datasets.count} dataset snapshots{datasets.latest ? ` · latest ${datasets.latest.version}` : ''}</p>
      </article>

      <article className="panel kpi-card">
        <span className="kpi-label">Models &amp; Champions</span>
        <strong className="kpi-value">{models.championCount} <span className="kpi-denom">/ {models.totalTasks} champions</span></strong>
        <p className="muted">
          <strong>{models.totalArtifacts.toLocaleString()}</strong> versioned model artifacts across {models.totalTasks} tasks
        </p>
        <p className="muted kpi-sub">{experiments.total} logged experiments ({experiments.kept} kept · {experiments.reverted} reverted)</p>
      </article>
    </section>

    <section className="panel">
      <div className="section-head">
        <div>
          <h2>Champions, Baselines &amp; Promotion Status</h2>
          <p className="muted">Comparing each task&apos;s promoted Lab champion (or latest rejected candidate) against the deterministic baseline on validation.</p>
        </div>
        <div className="row">
          <button type="button" className="secondary small" onClick={() => onNavigate('Models')}>Inspect Models</button>
          <button type="button" className="secondary small" onClick={() => onNavigate('Training')}>Training</button>
        </div>
      </div>
      <div className="table-wrap">
        <table className="compact">
          <thead>
            <tr>
              <th>Task</th>
              <th>Promotion Status</th>
              <th>Champion / Latest</th>
              <th>Val Macro-F1</th>
              <th>Deterministic Base</th>
              <th>Lift</th>
              <th>Examples (Tr / Va / Te)</th>
              <th>Versions</th>
              <th>Rejection Reasons &amp; Class Gaps</th>
            </tr>
          </thead>
          <tbody>
            {models.tasks.map((t: any) => {
              const active = t.championMetrics ?? t.latestModel;
              return <tr key={t.task}>
                <td><strong>{t.task}</strong></td>
                <td>{statusBadge(t.promotionStatus)}</td>
                <td className="mono">{active ? active.version : '—'}</td>
                <td><strong>{pct(active?.macroF1)}</strong></td>
                <td>{pct(active?.baselineMacroF1)}</td>
                <td className={active?.lift > 0 ? 'ok' : active?.lift < 0 ? 'bad' : ''}>{liftText(active?.lift)}</td>
                <td className="mono">{t.examples.train} / {t.examples.validation} / {t.examples.test}</td>
                <td>{t.modelCount}</td>
                <td className="ctx">
                  {t.rejectionReasons.length > 0 && <div className="reason-list">
                    {t.rejectionReasons.map((r: string, i: number) => <span key={i} className="block error">{r}</span>)}
                  </div>}
                  {t.underrepresentedClasses.length > 0 && <span className="block muted">
                    Low-support classes ({t.underrepresentedClasses.length}): {t.underrepresentedClasses.slice(0, 4).map((u: any) => `${u.label} (${u.trainCount}/${u.validationCount})`).join(', ')}
                    {t.underrepresentedClasses.length > 4 ? ` +${t.underrepresentedClasses.length - 4} more` : ''}
                  </span>}
                  {t.rejectionReasons.length === 0 && t.underrepresentedClasses.length === 0 && <span className="muted">Healthy coverage</span>}
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
    </section>

    <div className="two-col">
      <section className="panel">
        <div className="section-head">
          <div>
            <h2>Dataset Growth Over Time</h2>
            <p className="muted">{datasets.count} immutable snapshots ordered chronologically (oldest to newest).</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="compact">
            <thead>
              <tr><th>Snapshot</th><th>Created</th><th>Docs</th><th>Train</th><th>Val</th><th>Test</th><th>Total</th><th>Growth</th></tr>
            </thead>
            <tbody>
              {(datasets.growth ?? []).map((ds: any) => <tr key={ds.version}>
                <td className="mono">{ds.version}</td>
                <td className="muted">{ds.createdAt ? new Date(ds.createdAt).toLocaleDateString() : '—'}</td>
                <td>{ds.documents}</td>
                <td>{ds.trainExamples}</td>
                <td>{ds.validationExamples}</td>
                <td>{ds.testExamples}</td>
                <td><strong>{ds.totalExamples}</strong></td>
                <td style={{ minWidth: '7rem' }}>
                  <div className="bar-track" title={`${ds.totalExamples} total examples`}>
                    <div className="bar-fill" style={{ width: `${Math.max(4, Math.round((ds.totalExamples / maxExamples) * 100))}%` }}/>
                  </div>
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="section-head">
          <div>
            <h2>Model Performance Progression</h2>
            <p className="muted">Validation macro-F1 across successive trained versions per task.</p>
          </div>
          <label className="row">
            <span className="muted">Task</span>
            <select value={selectedTask} onChange={e => setSelectedTask(e.target.value)}>
              <option value="all">All 9 tasks</option>
              {models.tasks.map((t: any) => <option key={t.task} value={t.task}>{t.task}</option>)}
            </select>
          </label>
        </div>
        <div className="progression-list">
          {tasksToPlot.map((t: any) => {
            const points = t.progression ?? [];
            const first = points[0];
            const last = points[points.length - 1];
            const delta = first?.macroF1 != null && last?.macroF1 != null ? last.macroF1 - first.macroF1 : null;
            return <div key={t.task} className="progression-card">
              <div className="section-head">
                <strong>{t.task}</strong>
                <span className="muted">
                  {points.length} versions
                  {first && last && points.length > 1 ? ` · ${pct(first.macroF1)} → ${pct(last.macroF1)} (${liftText(delta)})` : last ? ` · ${pct(last.macroF1)}` : ''}
                </span>
              </div>
              <div className="spark-bars" aria-label={`${t.task} validation macro-F1 progression`}>
                {points.map((p: any) => {
                  const height = p.macroF1 != null ? Math.max(8, Math.round(p.macroF1 * 100)) : 8;
                  return <div key={p.version} className={`spark-bar ${p.isChampion ? 'champ' : ''}`}
                    style={{ height: `${height}%` }}
                    title={`${p.version}\nDataset: ${p.datasetVersion}\nVal F1: ${pct(p.macroF1)} (Base: ${pct(p.baselineMacroF1)})\nTrained: ${new Date(p.trainedAt).toLocaleString()}${p.isChampion ? '\n★ Champion' : ''}`}/>;
                })}
                {points.length === 0 && <span className="muted">No trained models yet</span>}
              </div>
            </div>;
          })}
        </div>
      </section>
    </div>

    <section className="panel">
      <div className="section-head">
        <div>
          <h2>Experiment History</h2>
          <p className="muted">Append-only ledger from <span className="mono">experiments.jsonl</span>, including kept, reverted, and inconclusive runs.</p>
        </div>
        <span className="muted">{experiments.total} recorded · {experiments.kept} kept · {experiments.reverted} reverted · {experiments.inconclusive} inconclusive</span>
      </div>
      {experiments.items.length === 0
        ? <p className="muted">No experiments recorded in <span className="mono">experiments.jsonl</span> yet.</p>
        : <div className="stack">
          {[...experiments.items].reverse().map((exp: any) => <article key={exp.id} className="record">
            <header>
              <div>
                <strong>#{exp.iteration} · {exp.title}</strong>
                <span className="block muted mono">{exp.id} · {exp.at ? new Date(exp.at).toLocaleString() : ''} · dataset {exp.datasetVersion || '—'}</span>
              </div>
              <div className="row">
                {outcomeBadge(exp.outcome)}
                <span className="chip">{Object.keys(exp.tasks ?? {}).length} tasks</span>
              </div>
            </header>
            {exp.hypothesis && exp.hypothesis !== exp.title && <p className="muted">{exp.hypothesis}</p>}
            {Object.keys(exp.tasks ?? {}).length > 0 && <div className="exp-tasks">
              {Object.entries(exp.tasks).map(([taskName, m]: [string, any]) => <span key={taskName} className={`chip ${m?.gatePassed === true ? 'v-verified' : m?.gatePassed === false ? 'warn' : ''}`}
                title={m?.failedChecks?.length ? `Gate failed: ${m.failedChecks.join('; ')}` : m?.note ?? ''}>
                {taskName}: {pct(m?.modelF1)} {m?.baselineF1 != null ? `(base ${pct(m.baselineF1)})` : ''}
              </span>)}
            </div>}
            {exp.findings?.length > 0 && <p className="muted"><strong>Findings:</strong> {exp.findings.join(' · ')}</p>}
            {exp.bottlenecks?.length > 0 && <p className="muted"><strong>Bottlenecks:</strong> {exp.bottlenecks.join(' · ')}</p>}
            {exp.nextStep && <p className="muted"><strong>Next step:</strong> {exp.nextStep}</p>}
          </article>)}
        </div>}
    </section>

    <section className="panel">
      <div className="section-head">
        <div>
          <h2>Next Training Priorities (AI &amp; Human Guidance)</h2>
          <p className="muted">Evidence-grounded bottlenecks derived from current promotion gates, class coverage, and unreviewed non-test splits.</p>
        </div>
      </div>
      <div className="stack">
        {recommendations.map((rec: any, i: number) => <article key={i} className="record">
          <header>
            <div>
              <strong>{rec.summary}</strong>
              <p className="muted">{rec.detail}</p>
            </div>
            <span className={`chip ${rec.priority === 'high' ? 'warn' : rec.priority === 'medium' ? 'busy' : ''}`}>{rec.priority} priority</span>
          </header>
          {rec.suggestedCommand && <code className="cmd-snippet">{rec.suggestedCommand}</code>}
        </article>)}
      </div>
    </section>
  </div>;
}
