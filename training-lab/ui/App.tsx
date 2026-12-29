import { useEffect, useState } from 'react';
import { api, getActor, setActor, useApi } from './api';
import { Progress } from './Progress';
import { Corpus } from './Corpus';
import { Review } from './Review';
import { Training } from './Training';
import { Evaluation } from './Evaluation';
import { Models } from './Models';
import { HumanWorkspace } from './HumanWorkspace';

const developerAreas = ['Progress', 'Corpus', 'Review', 'Training', 'Evaluation', 'Models'] as const;
const areas = ['Human', ...developerAreas] as const;
type Area = typeof areas[number];

export function App() {
  const [area, setArea] = useState<Area>(() => (areas as readonly string[]).includes(location.hash.slice(1).split('/')[0]) ? location.hash.slice(1).split('/')[0] as Area : 'Human');
  const [docId, setDocId] = useState<string | undefined>(() => location.hash.split('/')[1] || undefined);
  const [actor, setActorState] = useState(getActor());
  const summary = useApi('/summary');
  useEffect(() => { location.hash = docId && area === 'Review' ? `${area}/${docId}` : area; }, [area, docId]);
  useEffect(() => {
    // Follow links, back/forward and manual edits of the address (#Area or #Review/<docId>).
    const follow = () => {
      const [next, id] = location.hash.slice(1).split('/');
      if ((areas as readonly string[]).includes(next)) { setArea(next as Area); if (id) setDocId(id); }
    };
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  useEffect(() => { const t = window.setInterval(() => void summary.reload(), 4000); return () => window.clearInterval(t); }, [summary.reload]);
  const review = (id: string) => { setDocId(id); setArea('Review'); };
  const next = async () => { const n = await api('/next'); if (n.docId) review(n.docId); return n; };
  const queue = summary.data?.queue;
  return <div className="lab">
    <header className="lab-header">
      <div className="lab-title">
        <span className="lab-mark" aria-hidden="true">M</span>
        <div>
          <h1>Training Lab</h1>
          <p title={summary.data?.store ?? ''}>
            {summary.data?.store ? <span className="mono">{summary.data.store.split(/[\\/]/).slice(-2).join('/')}</span> : 'Motion academic document interpretation'}
          </p>
        </div>
      </div>
      <nav className="lab-tabs" aria-label="Training Lab areas">
        <button type="button" className={area === 'Human' ? 'active' : ''} aria-current={area === 'Human' ? 'page' : undefined}
          onClick={() => setArea('Human')}>Human Workspace</button>
        <button type="button" className={area !== 'Human' ? 'active' : ''} aria-current={area !== 'Human' ? 'page' : undefined}
          onClick={() => setArea('Progress')}>Developer Workspace</button>
      </nav>
      <div className="lab-status">
        {summary.data && <span className="chip" title={summary.data.store}>{summary.data.documents} docs · {summary.data.championCount ?? 0} champions</span>}
        {queue && (queue.pending + queue.running > 0) && <span className="chip busy">Processing {queue.pending + queue.running}</span>}
        {queue?.failed > 0 && <span className="chip warn">{queue.failed} failed</span>}
        <label className="actor">Reviewer
          <input value={actor} spellCheck={false} aria-label="Reviewer identity (type:name)" onChange={e => setActorState(e.target.value)}
            onBlur={() => { if (/^(human|agent):[\w.@-]+$/.test(actor)) setActor(actor); else setActorState(getActor()); }}/>
        </label>
      </div>
    </header>
    <main className="lab-main">
      {area === 'Human' && <HumanWorkspace actor={getActor()}/>}
      {area !== 'Human' && <nav className="lab-tabs developer-tabs" aria-label="Developer Workspace areas">
        {developerAreas.map(a => <button key={a} type="button" className={a === area ? 'active' : ''} aria-current={a === area ? 'page' : undefined} onClick={() => setArea(a)}>{a}</button>)}
      </nav>}
      {area === 'Progress' && <Progress onNavigate={setArea}/>}
      {area === 'Corpus' && <Corpus onReview={review} onNext={next} summary={summary.data}/>}
      {area === 'Review' && <Review docId={docId} onNext={next} onOpen={review}/>}
      {area === 'Training' && <Training/>}
      {area === 'Evaluation' && <Evaluation/>}
      {area === 'Models' && <Models/>}
    </main>
  </div>;
}
