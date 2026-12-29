import { useEffect, useId, useRef, useState } from 'react';
import type { AssistSyllabusQuestionResult } from '../../../shared/aiAssist';
import { surroundingSource, uniqueSourceEvidence, type ResolutionAnswer, type ResolutionTask } from '../../../shared/syllabusResolution';
import type { Semester, SourceEvidence, SyllabusResult } from '../../../shared/types';
import { services } from '../../api';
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

function expandedSnippet(entry: SourceEvidence, rows?: SyllabusResult['sourceRows']): string {
  const ctx = rows?.length ? surroundingSource(entry, rows) : undefined;
  if (!ctx || (!ctx.before.length && !ctx.after.length)) return entry.text.replace(/\s+/g, ' ').trim().slice(0, 260);
  const parts = [
    ...ctx.before.slice(-1).map(r => r.text.trim()),
    entry.text.trim(),
    ...ctx.after.slice(0, 1).map(r => r.text.trim()),
  ].filter(Boolean);
  const joined = parts.join(' ').replace(/\s+/g, ' ').trim();
  return joined.length > 280 ? `${joined.slice(0, 277).trimEnd()}…` : joined;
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
    {evidence && <p className="quiet">{evidence.locator ?? `Page ${evidence.page}`}</p>}
    {evidence && context ? <>
      <div className="resolution-quote" aria-label="Original extracted text">
        {context.before.length > 0 && <p className="resolution-quote-context">{context.before.map(row => row.text).join(' ')}</p>}
        <blockquote><mark>{evidence.text}</mark></blockquote>
        {context.after.length > 0 && <p className="resolution-quote-context">{context.after.map(row => row.text).join(' ')}</p>}
      </div>
      {(region || docx.length > 0) && <details>
        <summary>Show syllabus page crop</summary>
        {region && <SyllabusSourcePage file={file} page={evidence.page} evidence={evidence} region={region}/>}
        {!!docx.length && <DocxSourcePreview blocks={docx} locator={evidence.locator} focused/>}
      </details>}
    </> : <p className="quiet">Motion couldn’t link a passage. Check the syllabus or your course site for the date.</p>}
    {passages.length > 1 && <details>
      <summary>Other passages ({passages.length - 1})</summary>
      <ul className="resolution-choices">
        {passages.map((entry, i) => entry === evidence ? null : <li key={i}>
          <button type="button" className="secondary review-action" aria-pressed={evidence === entry} onClick={() => setSelection(i)}>
            {entry.locator ?? `Page ${entry.page}`} · {entry.text.replace(/\s+/g, ' ').slice(0, 70)}
          </button>
        </li>)}
      </ul>
    </details>}
    {sourceUrl && <a href={sourceUrl+(pdf&&evidence ? `#page=${evidence.page}` : '')} target="_blank" rel="noreferrer">Open full syllabus</a>}
  </aside>;
}

export function ResolutionQuestion({ task, source, preview, sourceUrl, onAnswer, onDefer, onOpenEditor, aiAssistEnabled, semester }: {
  task: ResolutionTask; source?: File; preview?: SyllabusResult; sourceUrl?: string;
  onAnswer: (answer: ResolutionAnswer) => void; onDefer?: () => void; onOpenEditor?: () => void;
  aiAssistEnabled?: boolean; semester?: Pick<Semester, 'label' | 'start' | 'end'>;
}) {
  const [value, setValue] = useState(task.value ?? '');
  const [manual, setManual] = useState(!task.candidates.length);
  const [error, setError] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<AssistSyllabusQuestionResult | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const manualInput = useRef<HTMLInputElement>(null);
  const validationId = useId();
  useEffect(() => {
    setValue(task.value ?? '');
    setManual(!task.candidates.length);
    setError('');
    setAiResult(null);
    setAiBusy(false);
    heading.current?.focus();
  }, [task.id]);

  // Quick 1/2/3 keyboard shortcuts for candidate buttons when not typing in an input
  useEffect(() => {
    if (!task.candidates.length || manual) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      const idx = Number(event.key) - 1;
      if (Number.isInteger(idx) && idx >= 0 && idx < task.candidates.length && idx < 3) {
        event.preventDefault();
        answer({ kind: 'candidate', value: task.candidates[idx].value });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [task.id, task.candidates, manual]);

  const answer = (response: ResolutionAnswer) => {
    try { onAnswer(response); setError(''); }
    catch (failure) { setError(failure instanceof Error ? failure.message : task.validation); }
  };

  const canUseAi = Boolean(
    aiAssistEnabled &&
    semester &&
    (task.field === 'date' || task.field === 'weight' || task.field === 'courseCode' || task.field === 'courseName')
  );

  async function requestAiAssist() {
    if (!canUseAi || !semester) return;
    setAiBusy(true);
    setAiResult(null);
    try {
      const passages = uniqueSourceEvidence([
        ...task.candidates.flatMap(c => c.evidence ?? []),
        ...task.evidence,
      ]).slice(0, 8).map(entry => expandedSnippet(entry, preview?.sourceRows));
      const res = await services.assistSyllabusQuestion({
        field: task.field as 'date' | 'weight' | 'courseCode' | 'courseName',
        question: task.question,
        entity: task.entity,
        semester: { label: semester.label, start: semester.start, end: semester.end },
        candidates: task.candidates.slice(0, 6).map(c => ({ value: c.value, label: c.displayLabel ?? c.label })),
        passages,
      });
      setAiResult(res);
    } catch (failure) {
      setAiResult({ suggestion: null, note: failure instanceof Error ? failure.message.replace(/^[A-Z_]+:\s*/, '') : 'AI assist unavailable.' });
    } finally {
      setAiBusy(false);
    }
  }

  const hasInput = task.response !== 'choice' && task.response !== 'acknowledge';
  const canLeaveUnknown = !!task.unresolved && task.field !== 'courseCode' && task.field !== 'courseName';
  const inputLabel = task.field === 'courseCode' ? 'Course code' : task.field === 'courseName' ? 'Course name' :
    task.field === 'contact' ? 'Name' : task.field === 'date' ? 'Deadline' :
    task.field === 'duplicate' ? 'Distinct assessment title' : 'Weight (%)';
  const deadline = task.field === 'date' && task.response === 'date';
  const identityField = task.field === 'courseCode' || task.field === 'courseName';
  return <div className={`resolution-layout${deadline ? ' deadline-question' : ''}`}>
    <div className="resolution-main">
      <div className="resolution-intro">
        <h3 tabIndex={-1} ref={heading}>{task.question}</h3>
        {!deadline && !identityField && <p className="quiet">{task.entity}</p>}
        {task.summary && <p className="resolution-summary-note">{task.summary}</p>}
      </div>
      <section className="resolution-question">
        {!deadline && task.context.length > 0 && <details><summary>Why this needs review</summary><ul>{task.context.map((text, i) => <li key={i}>{text}</li>)}</ul></details>}
        {!!task.candidates.length && <ul className="resolution-choices">
          {task.candidates.map((candidate, idx) => <li key={candidate.value}>
            <button type="button" className="secondary review-action resolution-choice-btn" onClick={() => answer({kind: 'candidate', value: candidate.value})}>
              <span className="resolution-choice-head">
                {idx < 3 && <kbd className="choice-key" aria-hidden="true">{idx + 1}</kbd>}
                <span className="resolution-choice-value">
                  {candidate.displayLabel ? `Use ${candidate.displayLabel}` : candidate.tentative ? candidate.label : `Use ${candidate.label}`}
                </span>
              </span>
              {candidate.sourceLabel && (!candidate.displayLabel || !candidate.displayLabel.includes(candidate.sourceLabel)) && (
                <span className="resolution-choice-source">{candidate.sourceLabel}</span>
              )}
            </button>
            {candidate.sourceLabel === 'From file name' && source?.name && (
              <small className="resolution-choice-meta">File: {source.name}</small>
            )}
            {candidate.inferredYear && <small>Year from your semester</small>}
            {!identityField && candidate.evidence?.[0] && <small>{expandedSnippet(candidate.evidence[0], preview?.sourceRows)}</small>}
          </li>)}
        </ul>}
        {aiResult && (
          <div className="ai-assist-box" role="status">
            {aiResult.suggestion ? (
              <>
                <p>
                  <strong>AI suggestion:</strong>{' '}
                  {aiResult.suggestion.kind === 'unresolved'
                    ? 'Leave open for now'
                    : aiResult.suggestion.value}{' '}
                  <span className="quiet">— {aiResult.suggestion.reason}</span>
                </p>
                <div className="form-actions">
                  {aiResult.suggestion.kind === 'unresolved' && canLeaveUnknown && (
                    <button type="button" className="secondary" onClick={() => answer({ kind: 'unresolved' })}>
                      Leave open
                    </button>
                  )}
                  {aiResult.suggestion.kind === 'value' && aiResult.suggestion.value && (
                    <button type="button" className="secondary" onClick={() => {
                      const matched = task.candidates.find(c => c.value === aiResult.suggestion!.value);
                      answer(matched ? { kind: 'candidate', value: matched.value } : { kind: 'value', value: aiResult.suggestion!.value! });
                    }}>
                      Apply {aiResult.suggestion.value}
                    </button>
                  )}
                </div>
              </>
            ) : (
              <p className="quiet">{aiResult.note || 'Could not confirm an answer from the excerpts.'}</p>
            )}
          </div>
        )}
        {task.sharedDeadlines && <details>
          <summary>Review {task.sharedDeadlines.length} dates together</summary>
          <ul className="resolution-choices">
            {task.sharedDeadlines.map(deadline => <li key={deadline.id}>
              <strong>{deadline.entity} · {deadline.value}</strong>
              <small>{deadline.evidence[0].text.slice(0, 220)}</small>
            </li>)}
          </ul>
          <button type="button" onClick={() => answer({kind: 'shared-year', deadlines: task.sharedDeadlines!.map(({id, value}) => ({id, value}))})}>
            Use {task.sharedDeadlines[0].value.slice(0, 4)} for these dates
          </button>
        </details>}
        {hasInput && manual && <label>{inputLabel}
          <input ref={manualInput} type={task.response === 'date' ? 'date' : task.response === 'percentage' ? 'number' : 'text'}
            min={task.response === 'percentage' ? 0 : undefined} max={task.response === 'percentage' ? 100 : undefined} step="any"
            aria-describedby={error ? validationId : undefined} aria-invalid={!!error || undefined}
            value={value} onChange={event => setValue(event.target.value)} onKeyDown={event => {
              if (event.key === 'Enter') { event.preventDefault(); answer({kind: 'value', value}); }
            }}/>
        </label>}
        {error && <p className="syllabus-issue" id={validationId} role="alert">{error}</p>}
        {!hasInput && !task.candidates.length && <p>{task.validation}</p>}
        <div className="form-actions resolution-secondary-actions">
          {hasInput && manual && <button type="button" className={deadline ? 'review-action' : undefined} disabled={!value.trim()} onClick={() => answer({kind: 'value', value})}>{deadline ? 'Save date' : 'Use this answer'}</button>}
          {hasInput && !manual && <button type="button" className="text-button" onClick={() => {
            setManual(true);requestAnimationFrame(() => manualInput.current?.focus());
          }}>{deadline ? 'Enter a date' : task.field === 'courseCode' ? 'Enter another code' : 'Enter another value'}</button>}
          {canLeaveUnknown && <button type="button" className="text-button" onClick={() => answer({kind: 'unresolved'})}>{task.unresolved}</button>}
          {canUseAi && <button type="button" className="text-button" disabled={aiBusy} onClick={() => void requestAiAssist()}>{aiBusy ? 'Checking…' : 'Ask AI'}</button>}
          {onDefer && !deadline && <button type="button" className="text-button" onClick={onDefer}>Skip for now</button>}
          {onOpenEditor && !deadline && <button type="button" className="text-button" onClick={onOpenEditor}>Full editor</button>}
        </div>
      </section>
    </div>
    {source && preview && <FocusedSyllabusEvidence key={task.id} entries={[...task.candidates.flatMap(candidate => candidate.evidence ?? []), ...task.evidence]} file={source} preview={preview} sourceUrl={sourceUrl ?? ''}/>}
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
