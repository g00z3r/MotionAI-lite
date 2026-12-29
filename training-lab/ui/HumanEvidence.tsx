import { useEffect, useState } from 'react';
import { SyllabusSourcePage } from '../../src/features/academic-ui/SyllabusSourcePage';
import type { LayoutRow } from '../core/interpreters';
import type { LabEvidence } from '../core/schemas';
import type { HumanJob, SourceSelection } from '../core/humanSchema';
import { api } from './api';

type Source = { rows: LayoutRow[]; pages: number };
const cache = new Map<string, Promise<Source>>();
export function humanLayout(job: HumanJob) {
  const key = job.docId + '/' + job.layoutHash;
  let result = cache.get(key);
  if (!result) {
    result = api<Source>('/human/source/' + job.docId + '?hash=' + job.layoutHash).catch(e => { cache.delete(key); throw e; });
    if (cache.size >= 8) cache.delete(cache.keys().next().value!);
    cache.set(key, result);
  }
  return result;
}
const sourceUrl = (job: HumanJob, page?: number) => '/api/documents/' + job.docId + '/source' + (job.format === 'pdf' && page ? '#page=' + page : '');
const textOf = (row: LayoutRow) => row.originalText ?? row.text;
const columnNames = /assessment|evaluation|weight|date|deadline|due|topic|readings?|week|component/i;

function Marked({ text, quote }: { text: string; quote?: string }) {
  if (!quote) return <>{text}</>;
  const index = text.toLowerCase().indexOf(quote.toLowerCase());
  if (index < 0) return <>{text}</>;
  return <>{text.slice(0, index)}<mark>{text.slice(index, index + quote.length)}</mark>{text.slice(index + quote.length)}</>;
}
function contextRows(rows: LayoutRow[], anchor: number, expanded: boolean) {
  const row = rows[anchor];
  if (!row) return [];
  const radius = expanded ? 8 : 2;
  const nearby = rows.slice(Math.max(0, anchor - radius), anchor + radius + 1).map((r, i) => [r, Math.max(0, anchor - radius) + i] as const)
    .filter(([r]) => r.page === row.page && !r.furniture && (!row.column || !r.column || r.column === row.column));
  if (row.method !== 'table') return nearby;
  const header = rows.slice(Math.max(0, anchor - 24), anchor).reverse().find(r => r.method === 'table' && r.cells.length > 1 &&
    r.cells.some(c => columnNames.test(c.text)) && r.cells.every(c => !/\d+\s*%/.test(c.text))
    && (r.page === row.page || r.heading === row.heading));
  const index = header ? rows.indexOf(header) : -1;
  return header && !nearby.some(([, at]) => at === index) ? [[header, index] as const, ...nearby] : nearby;
}

export function HumanEvidence({ job, evidence, selected, select }: {
  job: HumanJob; evidence: LabEvidence[]; selected: SourceSelection[]; select: (refs: SourceSelection[]) => void;
}) {
  const [source, setSource] = useState<Source>();
  const [error, setError] = useState('');
  const [active, setActive] = useState<number>();
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [original, setOriginal] = useState(job.format === 'pdf' && evidence.some(e => e.method === 'table' && !!e.box));
  const [file, setFile] = useState<File>();
  const [pageError, setPageError] = useState('');
  const [full, setFull] = useState(false);
  useEffect(() => {
    let alive = true;
    void humanLayout(job).then(data => { if (alive) setSource(data); }, e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [job]);
  useEffect(() => {
    if (!original || file || job.format !== 'pdf') return;
    const controller = new AbortController();
    void fetch(sourceUrl(job), { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('The original PDF could not be loaded.');
      setFile(new File([await response.blob()], job.filename, { type: 'application/pdf' }));
    }).catch(e => { if (!controller.signal.aborted) setPageError(e.message); });
    return () => controller.abort();
  }, [original, file, job]);
  const rows = source?.rows ?? [];
  const search = query.trim().toLowerCase();
  const results = search ? rows.flatMap((r, i) => textOf(r).toLowerCase().includes(search) || r.text.toLowerCase().includes(search) ? [i] : []) : [];
  const firstRow = evidence.find(e => e.rowIndex !== undefined)?.rowIndex;
  const index = active ?? firstRow ?? (job.page ? rows.findIndex(r => r.page === job.page) : undefined);
  const row = index !== undefined ? rows[index] : undefined;
  const page = row?.page ?? evidence[0]?.page ?? job.page;
  const box = row?.box;
  const region = box && !full ? { x: Math.max(0, box.x - 20), y: Math.max(0, box.y - 40), width: box.width + 40, height: box.height + 80 } : undefined;
  const linked = index === undefined ? [] : contextRows(rows, index, expanded);

  function toggle(index: number) {
    const row = rows[index];
    if (!row) return;
    if (selected.some(r => r.row === index)) { select(selected.filter(r => r.row !== index)); return; }
    const selection = window.getSelection();
    const selectedText = selection?.toString().trim();
    const quote = selectedText && selectedText.length <= 2000 && (textOf(row).includes(selectedText) || row.text.includes(selectedText)) ? selectedText : undefined;
    select([...selected, { row: index, quote }].slice(0, 30));
  }

  return <section className="panel human-evidence" aria-label="Syllabus evidence">
    <div className="section-head"><h3>Syllabus evidence</h3>{page && <a className="button secondary small" href={sourceUrl(job, page)} target="_blank" rel="noreferrer">
      {job.format === 'pdf' ? 'Open PDF at page ' + page : 'Open original syllabus'}</a>}</div>
    {error && <p className="error" role="alert">{error}</p>}
    {!evidence.length && <p className="warn-box">Motion could not locate a reliable passage for this answer. Search the syllabus or open the original.</p>}
    {evidence.length > 0 && <div className="human-excerpts">
      {evidence.slice(0, expanded ? 20 : 5).map((e, i) => <div key={i} className="human-excerpt">
        <div className="row"><strong>Page {e.page}</strong>{e.heading && <span className="muted">{e.heading}</span>}
          {e.rowIndex !== undefined && <button type="button" className="link" onClick={() => setActive(e.rowIndex)}>Jump to context</button>}</div>
        <p><mark>{e.text}</mark></p>
      </div>)}
    </div>}
    <label>Search the whole syllabus<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Assessment name, date, or phrase"/></label>
    {search && <div className="human-search" aria-label="Search results">
      <span className="muted" role="status">{results.length} matching rows{results.length > 50 && ' · first 50 shown'}</span>
      {results.slice(0, 50).map(i => <button key={i} type="button" className="secondary small" onClick={() => setActive(i)}>Page {rows[i].page} · <Marked text={textOf(rows[i]).slice(0, 180)} quote={query.trim()}/></button>)}
    </div>}
    {page && <div className="row">
      {job.format === 'pdf' && <button type="button" className="secondary small" onClick={() => setOriginal(!original)}>{original ? 'Hide original page' : 'Show original page'}</button>}
      {job.page && <button type="button" className="secondary small" onClick={() => { setActive(rows.findIndex(r => r.page === job.page)); setFull(!full); if (job.format === 'pdf') setOriginal(!full); }}>
        {full ? 'Show focused context' : 'Review whole page'}</button>}
      {row && <button type="button" className="secondary small" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less context' : 'Expand surrounding section'}</button>}
    </div>}
    {original && page && file && <SyllabusSourcePage file={file} page={page} evidence={box ? { page, box, text: textOf(row!), method: row!.method } : undefined} region={region}/>}
    {original && !file && <p role="status">{pageError || 'Loading original page…'}</p>}
    {linked.length > 0 && <div className="human-context">
      <p className="muted">Page {page} · select exact text or attach the full row</p>
      {(full && job.page ? rows.flatMap((r, i) => r.page === page && !r.furniture ? [[r, i] as const] : []) : linked).map(([r, at]) =>
        <div className={'human-source-row' + (at === index ? ' highlighted' : '')} key={at}>
          {r.method === 'table' && r.cells.length > 1
            ? <div role="row" className="human-cells">{r.cells.map((c, i) => <span role="cell" key={i}><Marked text={c.text} quote={search}/></span>)}</div>
            : <span><Marked text={textOf(r)} quote={search}/></span>}
          <button type="button" className="link" onMouseDown={e => e.preventDefault()} onClick={() => toggle(at)}
            aria-label={(selected.some(s => s.row === at) ? 'Detach evidence row ' : 'Attach evidence row ') + (at + 1)}>
            {selected.some(s => s.row === at) ? 'Attached' : 'Attach'}</button>
        </div>)}
    </div>}
    {selected.length > 0 && <div className="row" aria-label="Selected evidence">{selected.map(s => <button type="button" key={s.row} className="secondary small"
      onClick={() => toggle(s.row)} title={s.quote ?? rows[s.row]?.text}>Page {rows[s.row]?.page ?? '—'} · remove attachment</button>)}</div>}
  </section>;
}
