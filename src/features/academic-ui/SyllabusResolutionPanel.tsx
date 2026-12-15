import { useEffect, useId, useRef, useState } from 'react';
import { surroundingSource, uniqueSourceEvidence, type ResolutionAnswer, type ResolutionTask } from '../../../shared/syllabusResolution';
import type { SourceEvidence, SyllabusResult } from '../../../shared/types';
import { DocxSourcePreview, focusedDocxBlocks } from './DocxSourcePreview';
import { SyllabusSourcePage } from './SyllabusSourcePage';

function focusedRegion(anchor: SourceEvidence, context: SourceEvidence[]) {
  const box = anchor.box;
  if (!box || !Object.values(box).every(Number.isFinite) || box.width <= 0 || box.height <= 0) return;
  const nearby = context.flatMap(e => e.box && e.page === anchor.page && Math.abs(e.box.y - box.y) <= Math.max(75, box.height * 4) ? [e.box] : []);
  const boxes = [box, ...nearby];
  const x = Math.min(...boxes.map(b => b.x)) - 12;
  const y = Math.min(...boxes.map(b => b.y)) - 12;
  return { x, y, width: Math.max(...boxes.map(b => b.x + b.width)) + 12 - x, height: Math.max(...boxes.map(b => b.y + b.height)) + 12 - y };
}

export function FocusedSyllabusEvidence({ entries, file, preview, sourceUrl }: {
  entries: SourceEvidence[]; file: File; preview: SyllabusResult; sourceUrl: string;
}) {
  const [selection, setSelection] = useState(0);
  const passages = uniqueSourceEvidence(entries);
  const evidence = passages[selection] ?? passages[0];
  const context = evidence && surroundingSource(evidence, preview.sourceRows);
  const pdf = /\.pdf$/i.test(file.name);
  const region = pdf && evidence && context ? focusedRegion(evidence, [...context.before, ...context.after]) : undefined;
  const docx = evidence?.locator && preview.docxPreview ? focusedDocxBlocks(preview.docxPreview, evidence.locator) : [];
  const sourceHeading = useId();
  return <aside className="resolution-source" aria-labelledby={sourceHeading}>
    <h4 id={sourceHeading}>From your syllabus</h4>
    {passages.length > 1 && <label>Source passage<select value={passages[selection] ? selection : 0} onChange={e => setSelection(Number(e.target.value))}>
      {passages.map((entry, i) => <option key={i} value={i}>{entry.locator ?? `Page ${entry.page}`} · {entry.text.replace(/\s+/g, ' ').slice(0, 60)}</option>)}
    </select></label>}
    {evidence && context ? <>
      {region && <SyllabusSourcePage file={file} page={evidence.page} evidence={evidence} region={region}/>}
      {!!docx.length && <DocxSourcePreview blocks={docx} locator={evidence.locator} focused/>}
      {pdf && !region && <p className="quiet">The extracted passage has no reliable position on the page.</p>}
      <div className="resolution-quote" aria-label="Original extracted text">
        {evidence.heading && <p className="quiet">{evidence.heading}</p>}
        {context.before.map((row, i) => <p key={i}>{row.text}</p>)}
        <blockquote><mark>{evidence.text}</mark></blockquote>
        {context.after.map((row, i) => <p key={i}>{row.text}</p>)}
      </div>
    </> : <p className="quiet">No passage could be linked to this question.</p>}
    {sourceUrl && <a href={sourceUrl+(pdf&&evidence ? `#page=${evidence.page}` : '')} target="_blank" rel="noreferrer">Open full syllabus</a>}
  </aside>;
}

export function ResolutionQuestion({ task, source, preview, sourceUrl, onAnswer, onDefer }: {
  task: ResolutionTask; source?: File; preview?: SyllabusResult; sourceUrl?: string;
  onAnswer: (answer: ResolutionAnswer) => void; onDefer?: () => void;
}) {
  const [value, setValue] = useState(task.value ?? '');
  const [choice, setChoice] = useState('');
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const validationId = useId();
  useEffect(() => { heading.current?.focus(); }, []);
  const answer = (response: ResolutionAnswer) => {
    try { onAnswer(response); setError(''); }
    catch (failure) { setError(failure instanceof Error ? failure.message : task.validation); }
  };
  const hasInput = task.response !== 'choice' && task.response !== 'acknowledge';
  const canLeaveUnknown = !!task.unresolved && task.field !== 'courseCode' && task.field !== 'courseName';
  const selected = task.candidates.find((_, index) => String(index) === choice);
  return <div className="resolution-layout">
    <div className="resolution-intro">
      <h3 tabIndex={-1} ref={heading}>{task.question}</h3>
      <p className="quiet">{task.entity}</p>
    </div>
    {source && preview && <FocusedSyllabusEvidence key={selected?.value ?? task.id} entries={[...(selected?.evidence ?? []), ...task.evidence]} file={source} preview={preview} sourceUrl={sourceUrl ?? ''}/>}
    <section className="resolution-question">
      {task.context.length > 0 && <details><summary>Why this needs review</summary><ul>{task.context.map((text, i) => <li key={i}>{text}</li>)}</ul></details>}
      {!!task.candidates.length && <label>Choices from the review<select value={choice} onChange={e => setChoice(e.target.value)}>
        <option value="">Choose a value</option>
        {task.candidates.map((candidate, i) => <option key={i} value={i}>{candidate.label}</option>)}
      </select></label>}
      {hasInput && !selected && <label>{task.candidates.length ? 'Or enter a value' : task.field === 'courseCode' ? 'Course code' : task.field === 'courseName' ? 'Course name' : task.field === 'contact' ? 'Name' : task.field === 'date' ? 'Deadline' : task.field === 'duplicate' ? 'Distinct assessment title' : 'Weight (%)'}
        <input type={task.response === 'date' ? 'date' : task.response === 'percentage' ? 'number' : 'text'}
          min={task.response === 'percentage' ? 0 : undefined} max={task.response === 'percentage' ? 100 : undefined} step="any"
          aria-describedby={error ? validationId : undefined} aria-invalid={!!error || undefined}
          value={value} onChange={event => setValue(event.target.value)} onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); answer({kind: 'value', value}); }
          }}/>
      </label>}
      {error && <p className="syllabus-issue" id={validationId} role="alert">{error}</p>}
      {!hasInput && !task.unresolved && <p>{task.validation}</p>}
      <div className="form-actions">
        {(hasInput || task.candidates.length > 0) && <button type="button" disabled={!selected && (!hasInput || !value.trim())} onClick={() => answer(selected ? {kind: 'candidate', value: selected.value} : {kind: 'value', value})}>Use this answer</button>}
        {canLeaveUnknown && <button type="button" className="secondary" onClick={() => answer({kind: 'unresolved'})}>{task.unresolved}</button>}
        {onDefer && <button type="button" className="text-button" onClick={onDefer}>Review later</button>}
      </div>
    </section>
  </div>;
}

export function CourseIdentityFields({ code, name, onCode, onName, readOnly, required }: {
  code: string; name: string; onCode: (value: string) => void; onName: (value: string) => void; readOnly?: boolean; required?: boolean;
}) {
  return <fieldset className="course-identity">
    <legend className="sr-only">Course identity</legend>
    <div className="form-grid">
      <label>Course code<input value={code} maxLength={30} readOnly={readOnly} required={required} onChange={e => onCode(e.target.value)}/></label>
      <label>Course name<input value={name} maxLength={100} readOnly={readOnly} required={required} onChange={e => onName(e.target.value)}/></label>
    </div>
  </fieldset>;
}
