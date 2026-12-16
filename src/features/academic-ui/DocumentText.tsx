import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { callService } from '../../api';

export function DocumentText({ id, close }: { id: string; close: () => void }) {
  const [criteria, setCriteria] = useState({ search: '', offset: 0 });
  const result = useQuery({
    queryKey: ['document-text', id, criteria],
    queryFn: ({ signal }) => callService('inspectDocument', { id, ...criteria }, signal),
    retry: false
  });
  return <section className="document-text">
    <div className="section-heading"><h3>{result.data?.title || 'Source text'}</h3><button type="button" className="secondary" onClick={close}>Close text</button></div>
    <form onSubmit={event => {
      event.preventDefault();
      setCriteria({ search: String(new FormData(event.currentTarget).get('search')).trim(), offset: 0 });
    }}>
      <label>Find an exact phrase<input name="search" maxLength={200} /></label>
      <button>Find text</button>
    </form>
    {result.isPending && <p role="status">Reading Source text…</p>}
    {result.isError && <p role="alert">{result.error.message}</p>}
    {result.data && <>
      {result.data.knowledge.length > 0 && <details><summary>Previously saved source notes</summary>
        <ul>{result.data.knowledge.map((note, index) => <li key={index}>{note.label && <strong>{note.label} · </strong>}{note.text} {note.completeness === 'partial' && <em>Excerpt may be incomplete. </em>}{note.evidence.map(e => e.locator||'p. ' + e.page).join(', ')}</li>)}</ul>
      </details>}
      {result.data.passages.length ? <ol start={criteria.offset + 1}>{result.data.passages.map((passage, index) =>
        <li key={index}><small>{passage.locator||'Page '+passage.page}</small> {passage.text}</li>)}</ol> : <p>No rows match this phrase.</p>}
      {criteria.offset > 0 && <button className="secondary" onClick={() => setCriteria({ ...criteria, offset: criteria.offset - 20 })}>Previous rows</button>}
      {criteria.offset + 20 < result.data.total && <button className="secondary" onClick={() => setCriteria({ ...criteria, offset: criteria.offset + 20 })}>Next rows</button>}
    </>}
  </section>;
}
