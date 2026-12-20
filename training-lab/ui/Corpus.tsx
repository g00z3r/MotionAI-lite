import { useRef, useState, type DragEvent } from 'react';
import { api, useApi } from './api';

const statusLabel: Record<string, string> = { 'not-interpreted': 'Waiting', unreviewed: 'Ready to review', 'in-progress': 'In review', complete: 'Reviewed', flagged: 'Flagged' };

async function toBase64(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function Corpus({ onReview, onNext, summary }: { onReview: (id: string) => void; onNext: () => Promise<any>; summary?: any }) {
  const [filters, setFilters] = useState({ institution: '', discipline: '', status: '', search: '' });
  const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  const docs = useApi(`/documents${query ? `?${query}` : ''}`, [summary?.queue?.done, summary?.documents]);
  const [meta, setMeta] = useState({ institution: '', region: 'Ontario', permissionNote: '' });
  const [uploading, setUploading] = useState<string>();
  const [result, setResult] = useState<any>();
  const [message, setMessage] = useState<string>();
  const fileInput = useRef<HTMLInputElement>(null), folderInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  async function upload(list: File[], folder = false) {
    const files = list.filter(f => /\.(pdf|docx|txt)$/i.test(f.name));
    if (!files.length) { setMessage('Choose PDF, DOCX or text files.'); return; }
    setMessage(undefined); setResult(undefined);
    const totals = { imported: 0, duplicates: 0, rejected: 0, results: [] as any[] };
    for (let i = 0; i < files.length; i += 10) {
      setUploading(`Uploading ${Math.min(i + 10, files.length)} of ${files.length}…`);
      const chunk = await Promise.all(files.slice(i, i + 10).map(async f => ({ filename: f.name, relativePath: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, base64: await toBase64(f) })));
      try {
        const r = await api('/documents', { files: chunk, folder, ...meta });
        totals.imported += r.imported; totals.duplicates += r.duplicates; totals.rejected += r.rejected; totals.results.push(...r.results);
      } catch (e) { setMessage((e as Error).message); break; }
    }
    setUploading(undefined); setResult(totals); void docs.reload();
  }
  const drop = (e: DragEvent) => { e.preventDefault(); setDragging(false); void upload([...e.dataTransfer.files]); };
  const facets = docs.data?.facets;
  const queue = summary?.queue;
  return <div className="stack">
    <section className="panel upload">
      <div className="section-head"><h2>Add documents</h2><p className="muted">Course outlines and syllabi you are permitted to use. Files stay on this computer.</p></div>
      <div className={`drop ${dragging ? 'over' : ''}`} onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={drop}>
        <p><strong>Drop PDF, DOCX or text files here</strong></p>
        <div className="row">
          <button type="button" onClick={() => fileInput.current?.click()}>Choose files</button>
          <button type="button" className="secondary" onClick={() => folderInput.current?.click()}>Import a folder</button>
        </div>
        <input ref={fileInput} type="file" multiple accept=".pdf,.docx,.txt" hidden onChange={e => { void upload([...(e.target.files ?? [])]); e.target.value = ''; }}/>
        <input ref={folderInput} type="file" multiple hidden {...{ webkitdirectory: '' }} onChange={e => { void upload([...(e.target.files ?? [])], true); e.target.value = ''; }}/>
      </div>
      <div className="grid3">
        <label>Institution<input value={meta.institution} placeholder="e.g. McMaster University" onChange={e => setMeta({ ...meta, institution: e.target.value })}/></label>
        <label>Region<input value={meta.region} onChange={e => setMeta({ ...meta, region: e.target.value })}/></label>
        <label>Permission note<input value={meta.permissionNote} placeholder="e.g. Publicly posted course outline" onChange={e => setMeta({ ...meta, permissionNote: e.target.value })}/></label>
      </div>
      {uploading && <p role="status">{uploading}</p>}
      {message && <p className="error" role="alert">{message}</p>}
      {result && <p role="status" className="success">Imported {result.imported}{result.duplicates ? `, ${result.duplicates} already in the corpus` : ''}{result.rejected ? `, ${result.rejected} rejected` : ''}.
        {result.results.filter((r: any) => r.status === 'rejected').map((r: any) => <span key={r.filename} className="block muted">{r.filename}: {r.error}</span>)}</p>}
    </section>

    <section className="panel">
      <div className="section-head">
        <h2>Corpus</h2>
        <div className="row">
          {queue && <span className="muted">{queue.done} interpreted{queue.pending + queue.running ? ` · ${queue.pending + queue.running} in queue` : ''}{queue.failed ? ` · ${queue.failed} failed` : ''}</span>}
          {queue?.failed > 0 && <button type="button" className="secondary" onClick={async () => { await api('/queue/retry', {}); void docs.reload(); }}>Retry failed</button>}
          <button type="button" onClick={async () => { const n = await onNext(); if (!n.docId) setMessage(n.reason); }}>Review next</button>
        </div>
      </div>
      <div className="filters">
        <input type="search" placeholder="Search file, course or institution" aria-label="Search documents" value={filters.search} onChange={e => setFilters({ ...filters, search: e.target.value })}/>
        {(['institution', 'discipline', 'status'] as const).map(key => <select key={key} aria-label={`Filter by ${key}`} value={filters[key]} onChange={e => setFilters({ ...filters, [key]: e.target.value })}>
          <option value="">All {key === 'status' ? 'statuses' : `${key}s`}</option>
          {Object.entries(facets?.[key] ?? {}).map(([value, count]) => <option key={value} value={value === 'unknown' ? '' : value}>{statusLabel[value] ?? value} ({String(count)})</option>)}
        </select>)}
      </div>
      {docs.error && <p className="error">{docs.error}</p>}
      <div className="table-wrap">
        <table>
          <thead><tr><th>Document</th><th>Course</th><th>Institution</th><th>Discipline</th><th>Pages</th><th>Records</th><th>Status</th><th/></tr></thead>
          <tbody>
            {docs.data?.documents.map((d: any) => <tr key={d.docId}>
              <td><span className="filename" title={d.filename}>{d.filename}</span><span className="block muted mono">{d.docId}</span></td>
              <td>{d.courseCode ?? '—'}<span className="block muted">{d.term ?? ''}</span></td>
              <td>{d.institution ?? '—'}</td><td>{d.discipline ?? '—'}</td><td>{d.pages ?? '—'}</td>
              <td>{d.records}{d.pendingFields ? <span className="block muted">{d.pendingFields} fields to check</span> : null}</td>
              <td><span className={`status ${d.status}`}>{statusLabel[d.status] ?? d.status}</span>{d.queueError && <span className="block error" title={d.queueError}>Processing failed</span>}
                {d.hasText === false && <span className="block muted">No readable text (needs OCR)</span>}</td>
              <td>{d.status !== 'not-interpreted' && d.hasText !== false && <button type="button" className="secondary small" onClick={() => onReview(d.docId)}>{d.status === 'complete' ? 'Open' : 'Review'}</button>}</td>
            </tr>)}
            {docs.data && !docs.data.documents.length && <tr><td colSpan={8} className="empty">No documents yet. Add syllabi above or run <code>npm run lab -- import &lt;folder&gt;</code>.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  </div>;
}
