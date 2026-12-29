import { WorkspaceDateField } from './WorkspaceDateField';
import { useState } from 'react';
import type { DraftAssessment, SourceEvidence, SyllabusDraft, SyllabusResult } from '../../../shared/types';
import {
  applyGroupPairing,
  applyResolution,
  assessmentEvidence,
  groupReviewSummary,
  mergeDraftAssessments,
  previewMergeAssessments,
  shortDateLabel,
  splitDraftAssessment,
  type Candidate,
  type ResolutionTask,
} from '../../../shared/syllabusResolution';
import { academicTitleKey } from '../../../shared/syllabusReview';
import { describeAssessmentContribution } from '../../../shared/gradingEngine';
import { relativeDeadlineLabel, type DeadlineMeeting } from '../../../shared/relativeDeadline';

type Term = { start: string; end: string };

interface Props {
  draft: SyllabusDraft;
  term: Term;
  tasks: ResolutionTask[];
  usedCodes: string[];
  onChangeDraft: (next: SyllabusDraft) => void;
  onFocusEvidence: (entries: SourceEvidence[], primary?: SourceEvidence) => void;
  onError?: (message: string) => void;
  preview?: SyllabusResult;
  deadlineMeetings?: DeadlineMeeting[];
}

function rowDateDisplay(row: DraftAssessment, dateTask?: ResolutionTask): { text: string; tone: 'quiet' | 'attention' | 'muted' } {
  if (row.aggregate) return { text: '', tone: 'quiet' };
  if (row.dueDate) {
    const label = shortDateLabel(row.dueDate);
    return {
      text: row.deadlineStatus === 'tentative' ? `${label} (tentative)` : label,
      tone: row.deadlineStatus === 'tentative' ? 'attention' : 'quiet',
    };
  }
  if (row.deadlineStatus === 'conflicting' || (dateTask && dateTask.candidates.length >= 2 && row.quality?.status === 'conflicting')) {
    return { text: 'Check these two dates', tone: 'attention' };
  }
  if (row.relativeDeadline) return { text: relativeDeadlineLabel(row.relativeDeadline, shortDateLabel), tone: 'muted' };
  if (dateTask && dateTask.candidates.length >= 2) {
    return { text: 'Check these two dates', tone: 'attention' };
  }
  if (dateTask && dateTask.candidates.length === 1) {
    return { text: 'Choose a deadline', tone: 'attention' };
  }
  if (row.deadlineStatus === 'unannounced') return { text: 'Date unannounced', tone: 'muted' };
  return { text: 'Date unknown', tone: 'muted' };
}

export function InlineAssessmentList({
  draft,
  term,
  tasks,
  usedCodes,
  onChangeDraft,
  onFocusEvidence,
  onError,
  deadlineMeetings,
}: Props) {
  const [editingField, setEditingField] = useState<{ index: number; field: 'title' | 'date' | 'weight' } | null>(null);
  const [editValue, setEditValue] = useState('');
  const [structureIndex, setStructureIndex] = useState<number | null>(null);
  const [splitNames, setSplitNames] = useState<[string, string]>(['', '']);
  const [splitMode, setSplitMode] = useState(false);
  const [mergeTarget, setMergeTarget] = useState<number | null>(null);
  const [expandedExcerpts, setExpandedExcerpts] = useState<Record<number, boolean>>({});

  const policy = draft.details?.gradingPolicy;
  const includedEntries = draft.assessments
    .map((row, index) => ({ row, index }))
    .filter(item => item.row.include !== false);

  const groups = includedEntries.filter(item => item.row.aggregate);
  const groupKeys = new Set(groups.map(g => academicTitleKey(g.row.title)));

  const orderedSections: { parent?: { row: DraftAssessment; index: number }; children: { row: DraftAssessment; index: number }[] }[] = [];
  const emitted = new Set<number>();

  for (const item of includedEntries) {
    if (emitted.has(item.index)) continue;
    if (item.row.aggregate) {
      emitted.add(item.index);
      const pKey = academicTitleKey(item.row.title);
      const kids = includedEntries.filter(
        c => !c.row.aggregate && c.row.parentTitle && academicTitleKey(c.row.parentTitle) === pKey,
      );
      for (const k of kids) emitted.add(k.index);
      orderedSections.push({ parent: item, children: kids });
    } else if (!item.row.parentTitle || !groupKeys.has(academicTitleKey(item.row.parentTitle))) {
      emitted.add(item.index);
      orderedSections.push({ children: [item] });
    }
  }

  const updateRow = (index: number, patch: Partial<DraftAssessment>) => {
    const previous = draft.assessments[index];
    onChangeDraft({
      ...draft,
      assessments: draft.assessments.map((row, i) =>
        i === index
          ? { ...row, ...patch }
          : previous.aggregate && patch.title !== undefined && row.parentTitle === previous.title
            ? { ...row, parentTitle: patch.title || undefined }
            : row,
      ),
    });
  };

  const commitInlineEdit = () => {
    if (!editingField) return;
    const { index, field } = editingField;
    const row = draft.assessments[index];
    if (!row) {
      setEditingField(null);
      return;
    }
    if (field === 'title') {
      const clean = editValue.trim().slice(0, 150);
      if (clean && clean !== row.title) updateRow(index, { title: clean });
    } else if (field === 'date') {
      const clean = editValue.trim();
      if (clean !== (row.dueDate ?? '')) {
        if (clean && (clean < term.start || clean > term.end)) {
          onError?.(`Choose a date from ${term.start} through ${term.end}.`);
          return;
        }
        updateRow(index, {
          dueDate: clean || null,
          relativeDeadline: clean ? undefined : row.relativeDeadline,
          dateOptions: undefined,
          dateSuggestions: undefined,
          deadlineYearSuggestion: undefined,
          deadlineStatus: clean ? 'stated' : 'unknown',
          start: undefined,
          end: undefined,
          replace: false,
          reviewDecisions: { ...row.reviewDecisions, date: clean ? 'student-entry' : 'left-open' },
          quality: row.weightOptions?.length ? row.quality : { status: clean ? 'confident' : 'uncertain', reasons: [] },
        });
        onError?.('');
      }
    } else if (field === 'weight') {
      const clean = editValue.trim();
      const num = clean === '' ? null : Number(clean);
      if (num !== null && (!Number.isFinite(num) || num < 0 || num > 100)) {
        onError?.('Enter a percentage from 0 to 100.');
        return;
      }
      if (num !== row.weightPercent) {
        updateRow(index, {
          weightPercent: num,
          weightOptions: undefined,
          weightSuggestions: undefined,
          replace: false,
          reviewDecisions: { ...row.reviewDecisions, weight: num !== null ? 'student-entry' : 'left-open' },
          quality: row.dateOptions?.length ? row.quality : { status: 'uncertain', reasons: [] },
        });
        onError?.('');
      }
    }
    setEditingField(null);
  };

  const startEdit = (index: number, field: 'title' | 'date' | 'weight', current: string) => {
    setEditingField({ index, field });
    setEditValue(current);
    const ev = draft.assessments[index]?.evidence ?? [];
    if (ev.length) onFocusEvidence(ev, ev[0]);
  };

  const applyChoice = (task: ResolutionTask, candidate: Candidate) => {
    try {
      if (candidate.evidence?.length) onFocusEvidence(candidate.evidence, candidate.evidence[0]);
      onChangeDraft(applyResolution(draft, term, task.id, { kind: 'candidate', value: candidate.value }, usedCodes, deadlineMeetings));
      onError?.('');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : task.validation);
    }
  };

  const leaveOpen = (task: ResolutionTask) => {
    try {
      onChangeDraft(applyResolution(draft, term, task.id, { kind: 'unresolved' }, usedCodes, deadlineMeetings));
      onError?.('');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : task.validation);
    }
  };

  const openStructure = (index: number) => {
    if (structureIndex === index) {
      setStructureIndex(null);
      setSplitMode(false);
      setMergeTarget(null);
      return;
    }
    const row = draft.assessments[index];
    setStructureIndex(index);
    setSplitMode(false);
    setMergeTarget(null);
    const base = row?.title || 'Assessment';
    setSplitNames([`${base} (Part 1)`, `${base} (Part 2)`]);
  };

  const renderRow = (row: DraftAssessment, index: number, indented: boolean, proposedDate?: string) => {
    const dateTask = tasks.find(t => t.field === 'date' && t.index === index);
    const weightTask = tasks.find(t => t.field === 'weight' && t.index === index);
    const needsAttention = !row.aggregate && (
      row.deadlineStatus === 'conflicting' ||
      !!dateTask?.candidates.length ||
      !!weightTask?.candidates.length
    );
    const dateInfo = rowDateDisplay(row, dateTask);
    const weightLabel = row.weightPercent != null || row.optional
      ? describeAssessmentContribution(row.title, row.weightPercent, policy, row.parentTitle, row.optional)
      : '';
    const isEditingTitle = editingField?.index === index && editingField.field === 'title';
    const isEditingDate = editingField?.index === index && editingField.field === 'date';
    const isEditingWeight = editingField?.index === index && editingField.field === 'weight';
    const showStructure = structureIndex === index;
    const conflictCandidates = dateTask && dateTask.candidates.length >= 2 ? dateTask.candidates : [];
    const showInlineExcerpts = conflictCandidates.length >= 2 || !!expandedExcerpts[index];
    const mergePreview = showStructure && mergeTarget !== null ? previewMergeAssessments(draft, index, mergeTarget) : null;

    return (
      <li
        key={index}
        className={`inline-assessment-row${indented ? ' is-child' : ''}${needsAttention ? ' needs-attention' : ''}`}
        data-assessment-index={index}
      >
        <div className="inline-assessment-line">
          <div className="inline-assessment-title-cell">
            {isEditingTitle ? (
              <input
                type="text"
                className="inline-edit-input"
                aria-label={`Rename ${row.title || 'assessment'}`}
                autoFocus
                maxLength={150}
                value={editValue}
                onChange={e => setEditValue(e.target.value)}
                onBlur={commitInlineEdit}
                onKeyDown={e => {
                  if (e.key === 'Enter') { e.preventDefault(); commitInlineEdit(); }
                  if (e.key === 'Escape') { e.preventDefault(); setEditingField(null); }
                }}
              />
            ) : (
              <button
                type="button"
                className="inline-text-trigger inline-title-trigger"
                onClick={() => startEdit(index, 'title', row.title)}
                title="Click to rename"
              >
                {row.title || 'Untitled assessment'}
              </button>
            )}
          </div>

          <div className="inline-assessment-meta">
            {!row.aggregate && (
              isEditingDate ? (
                <WorkspaceDateField
                  type="date"
                  className="inline-edit-input inline-date-input"
                  aria-label={`Deadline for ${row.title}`}
                  autoFocus
                  min={term.start}
                  max={term.end}
                  value={editValue}
                  onChange={e => setEditValue(e.target.value)}
                  onBlur={commitInlineEdit}
                  onKeyDown={e => {
                    if (e.key === 'Enter') { e.preventDefault(); commitInlineEdit(); }
                    if (e.key === 'Escape') { e.preventDefault(); setEditingField(null); }
                  }}
                />
              ) : (
                <button
                  type="button"
                  className={`inline-text-trigger inline-date-trigger tone-${dateInfo.tone}`}
                  onClick={() => startEdit(index, 'date', row.dueDate ?? '')}
                  title="Click to edit deadline"
                >
                  {proposedDate && !row.dueDate ? `Proposed: ${shortDateLabel(proposedDate)}` : dateInfo.text}
                </button>
              )
            )}

            {isEditingWeight ? (
              <input
                type="number"
                className="inline-edit-input inline-weight-input"
                aria-label={`Weight for ${row.title}`}
                autoFocus
                min={0}
                max={100}
                step="any"
                placeholder="%"
                value={editValue}
                onChange={e => setEditValue(e.target.value)}
                onBlur={commitInlineEdit}
                onKeyDown={e => {
                  if (e.key === 'Enter') { e.preventDefault(); commitInlineEdit(); }
                  if (e.key === 'Escape') { e.preventDefault(); setEditingField(null); }
                }}
              />
            ) : (
              <button
                type="button"
                className={`inline-text-trigger inline-weight-trigger${weightLabel ? '' : ' is-empty'}`}
                onClick={() => startEdit(index, 'weight', row.weightPercent != null ? String(row.weightPercent) : '')}
                title="Click to edit weight"
              >
                {weightLabel || (row.parentTitle ? 'Weight open' : '—%')}
              </button>
            )}

            {!!row.evidence?.length && (
              <button
                type="button"
                className="text-button inline-meta-action"
                aria-label={`View source for ${row.title}`}
                onClick={() => {
                  onFocusEvidence(assessmentEvidence(row));
                  setExpandedExcerpts(prev => ({ ...prev, [index]: !prev[index] }));
                }}
              >
                Source
              </button>
            )}

            {!row.aggregate && (
              <button
                type="button"
                className="text-button inline-meta-action"
                aria-expanded={showStructure}
                onClick={() => openStructure(index)}
              >
                Edit structure
              </button>
            )}
          </div>
        </div>

        {/* Inline source-backed date choices directly on the row */}
        {dateTask && dateTask.candidates.length > 0 && !row.dueDate && (
          <div className="inline-resolution-bar" role="group" aria-label={`Deadline options for ${row.title}`}>
            <span className="inline-resolution-prompt">
              {dateTask.candidates.length >= 2 ? 'Check these two dates:' : 'Choose a deadline:'}
            </span>
            <div className="inline-choice-buttons">
              {dateTask.candidates.slice(0, 3).map(candidate => (
                <button
                  key={candidate.value}
                  type="button"
                  className="secondary inline-choice-btn"
                  onMouseEnter={() => candidate.evidence?.length && onFocusEvidence(candidate.evidence, candidate.evidence[0])}
                  onFocus={() => candidate.evidence?.length && onFocusEvidence(candidate.evidence, candidate.evidence[0])}
                  onClick={() => applyChoice(dateTask, candidate)}
                >
                  {candidate.displayLabel ?? candidate.label}
                </button>
              ))}
              <button
                type="button"
                className="text-button inline-choice-action"
                onClick={() => startEdit(index, 'date', '')}
              >
                Other date
              </button>
              {dateTask.unresolved && (
                <button
                  type="button"
                  className="text-button inline-choice-action"
                  onClick={() => leaveOpen(dateTask)}
                >
                  Leave open
                </button>
              )}
            </div>
          </div>
        )}

        {/* Inline source-backed weight choices if any real conflict/suggestion exists */}
        {weightTask && weightTask.candidates.length > 0 && row.weightPercent == null && (
          <div className="inline-resolution-bar" role="group" aria-label={`Weight options for ${row.title}`}>
            <span className="inline-resolution-prompt">Check weight:</span>
            <div className="inline-choice-buttons">
              {weightTask.candidates.slice(0, 3).map(candidate => (
                <button
                  key={candidate.value}
                  type="button"
                  className="secondary inline-choice-btn"
                  onFocus={() => candidate.evidence?.length && onFocusEvidence(candidate.evidence, candidate.evidence[0])}
                  onClick={() => applyChoice(weightTask, candidate)}
                >
                  Use {candidate.label}
                </button>
              ))}
              {weightTask.unresolved && (
                <button
                  type="button"
                  className="text-button inline-choice-action"
                  onClick={() => leaveOpen(weightTask)}
                >
                  Leave open
                </button>
              )}
            </div>
          </div>
        )}

        {/* Side-by-side / stacked competing excerpts right below the field */}
        {showInlineExcerpts && (
          <div className="inline-excerpts" aria-label={`Source excerpts for ${row.title}`}>
            {conflictCandidates.length >= 2 ? (
              conflictCandidates.slice(0, 3).map(candidate => (
                <div key={candidate.value} className="inline-excerpt-card">
                  <div className="inline-excerpt-header">
                    <strong>{candidate.displayLabel ?? candidate.label}</strong>
                    {candidate.evidence?.[0] && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => onFocusEvidence(candidate.evidence!, candidate.evidence![0])}
                      >
                        Page {candidate.evidence[0].page}
                      </button>
                    )}
                  </div>
                  {candidate.evidence?.[0] && (
                    <blockquote>{candidate.evidence[0].text.replace(/\t/g, '  ')}</blockquote>
                  )}
                </div>
              ))
            ) : (
              (row.evidence ?? []).slice(0, 2).map((ev, idx) => (
                <div key={idx} className="inline-excerpt-card">
                  <div className="inline-excerpt-header">
                    <strong>{ev.heading || `Page ${ev.page}`}</strong>
                    <button type="button" className="text-button" onClick={() => onFocusEvidence([ev], ev)}>
                      Highlight
                    </button>
                  </div>
                  <blockquote>{ev.text.replace(/\t/g, '  ')}</blockquote>
                </div>
              ))
            )}
          </div>
        )}

        {/* Occasional structural actions: Split & Merge */}
        {showStructure && !row.aggregate && (
          <div className="inline-structure-panel" aria-label={`Structure actions for ${row.title}`}>
            <div className="inline-structure-actions">
              <button
                type="button"
                className={splitMode ? '' : 'secondary'}
                onClick={() => { setSplitMode(true); setMergeTarget(null); }}
              >
                Split into two deliverables
              </button>
              {includedEntries.length > 1 && (
                <button
                  type="button"
                  className={!splitMode && mergeTarget !== null ? '' : 'secondary'}
                  onClick={() => {
                    setSplitMode(false);
                    const other = includedEntries.find(e => e.index !== index && !e.row.aggregate);
                    setMergeTarget(other ? other.index : null);
                  }}
                >
                  Merge with duplicate
                </button>
              )}
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  onChangeDraft({
                    ...draft,
                    assessments: draft.assessments.filter((_, i) => i !== index),
                  });
                  setStructureIndex(null);
                }}
              >
                Remove row
              </button>
              <button type="button" className="text-button" onClick={() => setStructureIndex(null)}>
                Close
              </button>
            </div>

            {splitMode && (
              <div className="inline-split-form">
                <div className="form-grid">
                  <label>
                    First deliverable
                    <input
                      type="text"
                      maxLength={150}
                      value={splitNames[0]}
                      onChange={e => setSplitNames([e.target.value, splitNames[1]])}
                    />
                  </label>
                  <label>
                    Second deliverable
                    <input
                      type="text"
                      maxLength={150}
                      value={splitNames[1]}
                      onChange={e => setSplitNames([splitNames[0], e.target.value])}
                    />
                  </label>
                </div>
                <div className="form-actions">
                  <button
                    type="button"
                    disabled={!splitNames[0].trim() || !splitNames[1].trim()}
                    onClick={() => {
                      onChangeDraft(splitDraftAssessment(draft, index, [splitNames[0].trim(), splitNames[1].trim()]));
                      setStructureIndex(null);
                      setSplitMode(false);
                    }}
                  >
                    Split deliverable
                  </button>
                  <button type="button" className="text-button" onClick={() => setSplitMode(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {!splitMode && mergeTarget !== null && (
              <div className="inline-merge-form">
                <p className="quiet">Choose the duplicate row to merge into <strong>{row.title}</strong>:</p>
                <div className="inline-merge-choices">
                  {includedEntries
                    .filter(e => e.index !== index && !e.row.aggregate)
                    .map(other => (
                      <button
                        key={other.index}
                        type="button"
                        className={mergeTarget === other.index ? '' : 'secondary'}
                        onClick={() => setMergeTarget(other.index)}
                      >
                        {other.row.title || 'Untitled'}
                        {other.row.dueDate ? ` · ${shortDateLabel(other.row.dueDate)}` : ''}
                        {other.row.weightPercent != null ? ` · ${other.row.weightPercent}%` : ''}
                      </button>
                    ))}
                </div>
                {mergePreview && (
                  <div className="inline-merge-preview">
                    {mergePreview.dateConflict && (
                      <p className="syllabus-issue">
                        Dates disagree: {mergePreview.dates.map(shortDateLabel).join(' vs ')}. You can pick the right date after merging.
                      </p>
                    )}
                    {mergePreview.weightConflict && (
                      <p className="syllabus-issue">
                        Weights disagree: {mergePreview.weights.map(w => `${w}%`).join(' vs ')}. You can pick the right weight after merging.
                      </p>
                    )}
                    {!mergePreview.dateConflict && !mergePreview.weightConflict && (
                      <p className="quiet">No conflicting dates or weights. Source excerpts will be combined.</p>
                    )}
                    <div className="form-actions">
                      <button
                        type="button"
                        onClick={() => {
                          onChangeDraft(mergeDraftAssessments(draft, index, mergeTarget));
                          setStructureIndex(null);
                          setMergeTarget(null);
                        }}
                      >
                        Apply merge
                      </button>
                      <button type="button" className="text-button" onClick={() => setMergeTarget(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="inline-assessment-list" aria-label="Extracted assessments">
      {orderedSections.map((section, sIdx) => {
        if (section.parent) {
          const { row: parent, index: pIdx } = section.parent;
          const summary = groupReviewSummary(draft, pIdx, tasks);
          const proposedByChild = new Map(summary?.proposedPairing?.map(p => [p.childIndex, p.date]) ?? []);
          return (
            <section key={`group-${pIdx}`} className="inline-assessment-group">
              <div className="inline-group-header">
                <div className="inline-group-title">
                  {editingField?.index === pIdx && editingField.field === 'title' ? (
                    <input
                      type="text"
                      className="inline-edit-input"
                      aria-label={`Rename group ${parent.title}`}
                      autoFocus
                      maxLength={150}
                      value={editValue}
                      onChange={e => setEditValue(e.target.value)}
                      onBlur={commitInlineEdit}
                      onKeyDown={e => {
                        if (e.key === 'Enter') { e.preventDefault(); commitInlineEdit(); }
                        if (e.key === 'Escape') { e.preventDefault(); setEditingField(null); }
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="inline-text-trigger inline-group-name"
                      onClick={() => startEdit(pIdx, 'title', parent.title)}
                    >
                      {parent.title}
                    </button>
                  )}
                  {parent.weightPercent != null && (
                    <span className="inline-group-weight"> · {parent.weightPercent}%</span>
                  )}
                </div>
                <div className="inline-group-status-area">
                  {summary?.statusLabel && (
                    <span className="inline-status-badge">{summary.statusLabel}</span>
                  )}
                  {!!parent.evidence?.length && (
                    <button
                      type="button"
                      className="text-button inline-meta-action"
                      onClick={() => onFocusEvidence(parent.evidence!, parent.evidence![0])}
                    >
                      Source
                    </button>
                  )}
                </div>
              </div>

              {summary?.proposedPairing && (
                <div className="inline-pairing-bar" role="region" aria-label={`Proposed date pairing for ${parent.title}`}>
                  <span>
                    Proposed pairing:{' '}
                    {summary.proposedPairing.map((p, i) => (
                      <span key={p.childIndex}>
                        {i > 0 ? ', ' : ''}
                        <strong>{p.title}</strong> → {shortDateLabel(p.date)}
                      </span>
                    ))}
                  </span>
                  <div className="form-actions">
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        try {
                          onChangeDraft(applyGroupPairing(draft, term, summary.proposedPairing!, usedCodes));
                          onError?.('');
                        } catch (err) {
                          onError?.(err instanceof Error ? err.message : 'Could not apply proposed pairing.');
                        }
                      }}
                    >
                      Apply proposed pairing
                    </button>
                  </div>
                </div>
              )}

              {section.children.length > 0 && (
                <ul className="inline-assessment-ul">
                  {section.children.map(child =>
                    renderRow(child.row, child.index, true, proposedByChild.get(child.index)),
                  )}
                </ul>
              )}
            </section>
          );
        }

        return (
          <ul key={`standalone-${sIdx}`} className="inline-assessment-ul">
            {section.children.map(item => renderRow(item.row, item.index, false))}
          </ul>
        );
      })}
    </div>
  );
}
