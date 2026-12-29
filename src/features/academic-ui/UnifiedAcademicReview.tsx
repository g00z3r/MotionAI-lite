import { dateRange, longDate, timeRange } from './workspaceDates';
import { WorkspaceDateField } from './WorkspaceDateField';
import { useEffect, useMemo, useRef, useState } from 'react';
import { activityLabels, calendarWeekday, classKinds } from '../../../shared/academicCalendar';
import {
  formatSyllabusClassSummary,
  formatTimetableSummary,
  type ClassConflictChoice,
  type EffectiveClassBlock,
  type ReconciledSemesterDraft,
  type UnifiedReviewItem
} from '../../../shared/semesterDraft';
import { applyResolution, shortDateLabel, type ResolutionAnswer } from '../../../shared/syllabusResolution';
import { relativeDeadlineLabel } from '../../../shared/relativeDeadline';
import { academicTitleKey } from '../../../shared/syllabusReview';
import { timetableCodeKey, type TimetableMeeting } from '../../../shared/timetable';
import type { StudentContext, SyllabusDraft } from '../../../shared/types';
import { services } from '../../api';
import { positionCalendarBlocks } from './calendarLayout';
import { FocusedSyllabusEvidence, ResolutionQuestion } from './SyllabusResolutionPanel';
import { SyllabusSourcePage } from './SyllabusSourcePage';
import { TimetableImage } from './TimetableImport';
import type { SavedTimetableFile, SavedUnifiedSyllabusItem } from './syllabusDraftStorage';
import { clockLabel, clockMinute, monthDay } from './workspaceDates';

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const isImageFile = (file: File) =>
  /^image\/(png|jpeg|webp)$/.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name);

function MissingAssessmentForm({ item, onAdd }: {
  item: SavedUnifiedSyllabusItem;
  onAdd: (title: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  return <details className="add-missing-assessment">
    <summary>Add a missing assignment or test</summary>
    <form onSubmit={event => {
      event.preventDefault();
      const name = title.trim();
      const key = academicTitleKey(name);
      if (!key || item.draft?.assessments.some(row => row.include !== false && academicTitleKey(row.title) === key)) {
        setError(key ? 'There is already an assessment with that name.' : 'Enter the assignment or test name.');
        return;
      }
      onAdd(name);
      setTitle('');
      setError('');
    }}>
      <label>Assignment or test name<input value={title} onChange={event => setTitle(event.target.value)} maxLength={150} required /></label>
      {error && <p className="syllabus-issue" role="alert">{error}</p>}
      <button type="submit" className="secondary review-action">Add to date review</button>
    </form>
  </details>;
}

function UnifiedWeekGrid({
  classes,
  onSelectBlock
}: {
  classes: EffectiveClassBlock[];
  onSelectBlock: (block: EffectiveClassBlock) => void;
}) {
  if (!classes.length) return null;
  const first = Math.floor(Math.min(...classes.map(b => clockMinute(b.startTime))) / 60) * 60;
  const last = Math.ceil(Math.max(...classes.map(b => clockMinute(b.endTime))) / 60) * 60;
  const hourHeight = 56;
  const top = (minutes: number) => ((minutes - first) * hourHeight) / 60;

  return (
    <div className="timetable-week-scroll" tabIndex={0} aria-label="Unified weekly class preview">
      <div className="timetable-week">
        <span />
        {days.map(day => (
          <strong key={day}>{day.slice(0, 3)}</strong>
        ))}
        <div className="timetable-axis" style={{ height: top(last) }}>
          {Array.from({ length: Math.max(1, (last - first) / 60) }, (_, i) => (
            <span key={i} style={{ top: i * hourHeight }}>
              {clockLabel(first + i * 60)}
            </span>
          ))}
        </div>
        {days.map((day, idx) => (
          <div key={day} className="timetable-day" style={{ height: top(last) }}>
            {positionCalendarBlocks(
              classes
                .filter(b => b.day === idx + 1)
                .map(b => ({ row: b, start: clockMinute(b.startTime), end: clockMinute(b.endTime) }))
            ).map(({ row, start, end, lane, lanes }) => (
              <button
                key={row.id}
                type="button"
                className="timetable-block"
                data-included="true"
                data-review={!!row.needsReview}
                onClick={() => onSelectBlock(row)}
                style={{
                  top: top(start),
                  height: Math.max(14, top(end) - top(start) - 2),
                  left: `calc(${(100 * lane) / lanes}% + .12rem)`,
                  right: `calc(${(100 * (lanes - lane - 1)) / lanes}% + .12rem)`
                }}
                aria-label={`${row.courseCode}, ${day}, ${timeRange(row.startTime, row.endTime)}, ${activityLabels[row.kind]}`}
              >
                <strong>{row.courseCode}</strong>
                <small>
                  {activityLabels[row.kind]} · {timeRange(row.startTime, row.endTime)}
                </small>
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function TimetableSourceEvidenceBox({
  meeting,
  sourceFile
}: {
  meeting: TimetableMeeting;
  sourceFile?: File;
}) {
  return (
    <aside className="resolution-source" aria-label="From your timetable">
      <h4>From your timetable</h4>
      <p className="quiet">{formatTimetableSummary([meeting])}</p>
      {sourceFile && isImageFile(sourceFile) && (
        <TimetableImage file={sourceFile} box={meeting.evidence?.box} />
      )}
      {sourceFile && /\.pdf$/i.test(sourceFile.name) && meeting.evidence && (
        <SyllabusSourcePage
          file={sourceFile}
          page={meeting.evidence.page}
          evidence={meeting.evidence}
          sourceLabel="timetable"
          relativeBox={meeting.evidence.locator?.includes('relative coordinates')}
        />
      )}
      {meeting.evidence && (
        <div className="resolution-quote" aria-label="Timetable extracted text">
          <blockquote>
            <mark>{meeting.evidence.text}</mark>
          </blockquote>
        </div>
      )}
      {!meeting.evidence && !sourceFile && (
        <p className="quiet">Entered manually in your timetable.</p>
      )}
    </aside>
  );
}

export function UnifiedAcademicReview({
  s,
  reconciled,
  timetableFiles,
  timetableMeetings,
  timetableSourceByMeetingId,
  useSemesterDatesForTimetable,
  syllabusFiles,
  onSetUseSemesterDates,
  onResolveConflict,
  onEditMeeting,
  onAddManualMeeting,
  onUpdateSyllabus,
  onAcceptBounds,
  onInspectSyllabus,
  onRetryTimetableFile,
  onReplaceTimetableFile,
  onRemoveTimetableFile,
  onRetrySyllabusFile,
  onReplaceSyllabusFile,
  onManualSyllabusPdf,
  onRemoveSyllabusFile,
  onBack,
  onContinue
}: {
  s: StudentContext;
  reconciled: ReconciledSemesterDraft;
  timetableFiles: SavedTimetableFile[];
  timetableMeetings: TimetableMeeting[];
  timetableSourceByMeetingId: Record<string, string>;
  useSemesterDatesForTimetable: boolean;
  syllabusFiles: SavedUnifiedSyllabusItem[];
  onSetUseSemesterDates: (value: boolean) => void;
  onResolveConflict: (conflictId: string, choice: ClassConflictChoice) => void;
  onEditMeeting: (meetingId: string, patch: Partial<TimetableMeeting>) => void;
  onAddManualMeeting: (defaultCode?: string) => string;
  onUpdateSyllabus: (id: string, updater: (item: SavedUnifiedSyllabusItem) => SavedUnifiedSyllabusItem) => void;
  onAcceptBounds: (syllabusId: string, bounds: { start: string; end: string }) => void;
  onInspectSyllabus: (syllabusId: string) => void;
  onRetryTimetableFile: (id: string) => void;
  onReplaceTimetableFile: (id: string, file: File) => void;
  onRemoveTimetableFile: (id: string) => void;
  onRetrySyllabusFile: (id: string) => void;
  onReplaceSyllabusFile: (id: string, file: File) => void;
  onManualSyllabusPdf: (id: string) => void;
  onRemoveSyllabusFile: (id: string) => void;
  onBack: () => void;
  onContinue: () => void;
}) {
  const [deferredIds, setDeferredIds] = useState<string[]>([]);
  const [showOptional, setShowOptional] = useState(false);
  const [editingMeetingId, setEditingMeetingId] = useState<string | null>(null);
  const [sourceUrls, setSourceUrls] = useState<Record<string, string>>({});
  const [undoStack, setUndoStack] = useState<Array<{ syllabusId: string; draft: SyllabusDraft; label: string }>>([]);
  const [aiAssistEnabled, setAiAssistEnabled] = useState(false);
  const [initialQuestionCount, setInitialQuestionCount] = useState<number | null>(null);
  const meetingEditRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void services.getAiAssistConfig({}).then(c => setAiAssistEnabled(c.enabled)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!reconciled.hasReading && initialQuestionCount === null && reconciled.requiredItems.length > 0) {
      setInitialQuestionCount(reconciled.requiredItems.length);
    }
  }, [reconciled.hasReading, reconciled.requiredItems.length, initialQuestionCount]);

  // Manage object URLs for syllabus source links cleanly.
  useEffect(() => {
    const urls: Record<string, string> = {};
    for (const item of syllabusFiles) {
      urls[item.id] = URL.createObjectURL(item.file);
    }
    setSourceUrls(urls);
    return () => {
      for (const url of Object.values(urls)) URL.revokeObjectURL(url);
    };
  }, [syllabusFiles]);

  const timetableFileMap = useMemo(
    () => new Map(timetableFiles.map(f => [f.id, f.file])),
    [timetableFiles]
  );
  const syllabusFileMap = useMemo(
    () => new Map(syllabusFiles.map(f => [f.id, f])),
    [syllabusFiles]
  );

  const visibleItems: UnifiedReviewItem[] = useMemo(() => {
    const pool = showOptional ? reconciled.reviewItems : reconciled.requiredItems;
    const active = pool.filter(item => !deferredIds.includes(item.id));
    return active.length > 0 ? active : pool;
  }, [reconciled.requiredItems, reconciled.reviewItems, showOptional, deferredIds]);

  const [newAssessmentId, setNewAssessmentId] = useState<string>();
  const currentItem = visibleItems.find(item => item.id === newAssessmentId) ?? visibleItems[0];
  const failedTimetable = timetableFiles.filter(f => f.status === 'error');
  const failedSyllabi = syllabusFiles.filter(f => f.status === 'error');
  const editingMeeting = editingMeetingId
    ? timetableMeetings.find(m => m.id === editingMeetingId)
    : undefined;

  const totalDeadlines = reconciled.courses.reduce((sum, c) => sum + c.datedAssessmentsCount, 0);
  const totalClasses = reconciled.effectiveClasses.length;

  function openMeetingEditor(id: string) {
    setEditingMeetingId(id);
    requestAnimationFrame(() => meetingEditRef.current?.focus());
  }

  function handleAnswerSyllabusQuestion(
    item: Extract<UnifiedReviewItem, { kind: 'syllabus-question' }>,
    answer: ResolutionAnswer
  ) {
    const syn = syllabusFileMap.get(item.syllabusSourceId);
    if (!syn?.draft) return;
    const prevDraft = structuredClone(syn.draft);
    const otherCodes = syllabusFiles.flatMap(other =>
      other.id !== syn.id && other.status !== 'error' && other.draft?.courseCode
        ? [other.draft.courseCode]
        : []
    );
    const effectiveTerm = { ...s.semester, ...syn.acceptedBounds };
    const updated = applyResolution(syn.draft, effectiveTerm, item.task.id, answer, otherCodes, item.deadlineMeetings);
    setUndoStack(prev => [...prev.slice(-14), { syllabusId: syn.id, draft: prevDraft, label: item.task.entity || item.courseLabel }]);
    onUpdateSyllabus(syn.id, row => ({ ...row, draft: updated }));
    setDeferredIds(prev => prev.filter(id => id !== item.id));
  }

  function handleUndoLastAnswer() {
    const last = undoStack.at(-1);
    if (!last) return;
    setUndoStack(prev => prev.slice(0, -1));
    onUpdateSyllabus(last.syllabusId, row => ({ ...row, draft: last.draft }));
  }

  function renderMeetingEditorFields(meeting: TimetableMeeting, onClose?: () => void) {
    const fileId = timetableSourceByMeetingId[meeting.id];
    const sourceFile = fileId ? timetableFileMap.get(fileId) : undefined;
    return (
      <div ref={meetingEditRef} tabIndex={-1} className="timetable-edit" aria-label="Edit class meeting">
        <div className="section-heading">
          <h3>Edit {meeting.code || 'class meeting'}</h3>
          {onClose && (
            <button type="button" className="text-button" onClick={onClose}>
              Close
            </button>
          )}
        </div>
        <div className="timetable-edit-columns">
          <div className="form-grid">
            <label>
              Course code
              <input
                maxLength={30}
                value={meeting.code}
                placeholder="e.g. MATH 2FM3"
                onChange={e => onEditMeeting(meeting.id, { code: e.target.value })}
              />
            </label>
            <label>
              Meeting type
              <select
                value={meeting.kind}
                onChange={e =>
                  onEditMeeting(meeting.id, { kind: e.target.value as TimetableMeeting['kind'] })
                }
              >
                {classKinds.map(kind => (
                  <option key={kind} value={kind}>
                    {activityLabels[kind]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Section
              <input
                maxLength={80}
                value={meeting.section || ''}
                onChange={e => onEditMeeting(meeting.id, { section: e.target.value })}
              />
            </label>
            <label>
              Day
              <select
                value={meeting.day || ''}
                onChange={e =>
                  onEditMeeting(meeting.id, { day: Number(e.target.value) || undefined })
                }
              >
                <option value="">Choose a day</option>
                {days.map((day, i) => (
                  <option key={day} value={i + 1}>
                    {day}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Start time
              <WorkspaceDateField
                type="time"
                value={meeting.start || ''}
                onChange={e => onEditMeeting(meeting.id, { start: e.target.value || undefined })}
              />
            </label>
            <label>
              End time
              <WorkspaceDateField
                type="time"
                value={meeting.end || ''}
                onChange={e => onEditMeeting(meeting.id, { end: e.target.value || undefined })}
              />
            </label>
            <label>
              Location
              <input
                maxLength={300}
                value={meeting.location || ''}
                onChange={e => onEditMeeting(meeting.id, { location: e.target.value })}
              />
            </label>
            <label>
              Repeat
              <select
                value={
                  meeting.recurrence && meeting.recurrence.start === meeting.recurrence.end
                    ? 0
                    : meeting.recurrence?.interval || 1
                }
                onChange={e => {
                  const interval = Number(e.target.value);
                  const start = meeting.recurrence?.start || s.semester.start;
                  const end = interval
                    ? meeting.recurrence?.end === start
                      ? undefined
                      : meeting.recurrence?.end
                    : start;
                  onEditMeeting(meeting.id, {
                    recurrence: { ...meeting.recurrence, start, end, interval: interval || 1 },
                    ...(!interval ? { day: calendarWeekday(start) } : {})
                  });
                }}
              >
                <option value={0}>One date</option>
                <option value={1}>Every week</option>
                <option value={2}>Every 2 weeks</option>
              </select>
            </label>
          </div>
          <div className="timetable-evidence">
            {meeting.issues.map(issue => (
              <p className="syllabus-issue" key={issue}>
                {issue}
              </p>
            ))}
            <TimetableSourceEvidenceBox meeting={meeting} sourceFile={sourceFile} />
            <div className="form-actions">
              {meeting.issues.length > 0 && !meeting.reviewed && (
                <button
                  type="button"
                  onClick={() => onEditMeeting(meeting.id, { reviewed: true, include: true })}
                >
                  Use reviewed details
                </button>
              )}
              <button
                type="button"
                className="text-button danger"
                onClick={() => {
                  onEditMeeting(meeting.id, { include: false });
                  if (editingMeetingId === meeting.id) setEditingMeetingId(null);
                }}
              >
                Leave out of import
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="settings-stack">
      <div className="section-heading">
        <div>
          <h2>Academic review</h2>
          <p className="quiet" role="status" aria-live="polite">
            {reconciled.hasReading
              ? 'Still reading uploaded files…'
              : `${reconciled.courses.length} ${reconciled.courses.length === 1 ? 'course' : 'courses'} · ${totalClasses} ${totalClasses === 1 ? 'class slot' : 'class slots'} · ${totalDeadlines} ${totalDeadlines === 1 ? 'deadline' : 'deadlines'}`}
          </p>
        </div>
        {undoStack.length > 0 && (
          <button type="button" className="text-button" onClick={handleUndoLastAnswer}>
            Undo last choice
          </button>
        )}
      </div>

      {/* Calm all-clear banner when zero blocking questions remain */}
      {!currentItem && reconciled.canCommit && !reconciled.hasReading && reconciled.courses.length > 0 && (
        <div className="review-ready-banner" role="status">
          <div>
            <strong>Ready to continue</strong>
            <p className="quiet">
              {reconciled.courses.length} {reconciled.courses.length === 1 ? 'course' : 'courses'},{' '}
              {totalClasses} weekly {totalClasses === 1 ? 'class' : 'classes'}, and{' '}
              {totalDeadlines} {totalDeadlines === 1 ? 'deadline' : 'deadlines'} checked.
            </p>
          </div>
          <div className="form-actions">
            {reconciled.optionalItems.length > 0 && !showOptional && (
              <button type="button" className="text-button" onClick={() => setShowOptional(true)}>
                Check {reconciled.optionalItems.length} optional
              </button>
            )}
            <button type="button" onClick={onContinue}>
              Continue to preferences
            </button>
          </div>
        </div>
      )}

      {/* Unified weekly timetable preview */}
      {reconciled.effectiveClasses.length > 0 && (
        <details className="workspace-section academic-week" open={!currentItem}>
          <summary>Weekly class schedule</summary>
          <UnifiedWeekGrid
            classes={reconciled.effectiveClasses}
            onSelectBlock={block => {
              if (block.timetableMeetingId) openMeetingEditor(block.timetableMeetingId);
              else if (block.syllabusSourceId) onInspectSyllabus(block.syllabusSourceId);
            }}
          />
          {reconciled.needsTimetableDateConfirmation && (
            <p className="quiet timetable-confirm">
              Weekly classes repeat across {s.semester.label} ({monthDay(s.semester.start)} –{' '}
              {monthDay(s.semester.end)}). Teaching breaks from syllabi apply automatically.{' '}
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={useSemesterDatesForTimetable}
                  onChange={e => onSetUseSemesterDates(e.target.checked)}
                />
                <span>Use semester dates</span>
              </label>
            </p>
          )}
        </details>
      )}

      {/* Inline meeting editor when user clicks a block on the weekly preview */}
      {editingMeeting && renderMeetingEditorFields(editingMeeting, () => setEditingMeetingId(null))}

      {/* Focused resolution queue — prioritized questions across BOTH timetable and syllabi */}
      {currentItem && (
        <div className={'workspace-section unified-resolution-card' +
          (currentItem.kind === 'syllabus-question' && currentItem.task.field === 'date' ? ' deadline-review-card' : '')}>
          {initialQuestionCount && initialQuestionCount > 1 && (
            <div className="review-progress-bar" aria-hidden="true">
              <div
                className="review-progress-fill"
                style={{ width: `${Math.min(100, Math.max(8, Math.round(((initialQuestionCount - visibleItems.length + 1) / initialQuestionCount) * 100)))}%` }}
              />
            </div>
          )}
          <div className="section-heading">
            <strong>{currentItem.courseLabel}</strong>
            <small className="quiet">
              {visibleItems.length === 1
                ? 'Last item to check'
                : `${visibleItems.length} left to check`}
            </small>
          </div>

          {currentItem.kind === 'class-conflict' && (() => {
            const { conflict } = currentItem;
            const syn = syllabusFileMap.get(conflict.syllabusSourceId);
            const firstMeeting = conflict.timetableMeetings[0];
            const ttFileId = firstMeeting ? timetableSourceByMeetingId[firstMeeting.id] : undefined;
            const ttFile = ttFileId ? timetableFileMap.get(ttFileId) : undefined;
            return (
              <div className="settings-stack">
                <div>
                  <h3>Conflicting class time for {conflict.courseLabel}</h3>
                  <p className="quiet">{conflict.reason}</p>
                </div>
                <div className="dual-evidence-grid">
                  {firstMeeting && (
                    <TimetableSourceEvidenceBox meeting={firstMeeting} sourceFile={ttFile} />
                  )}
                  {syn?.preview ? (
                    <FocusedSyllabusEvidence
                      entries={conflict.syllabusActivity.evidence ?? []}
                      file={syn.file}
                      preview={syn.preview}
                      sourceUrl={sourceUrls[syn.id] ?? ''}
                    />
                  ) : (
                    <aside className="resolution-source">
                      <h4>From your syllabus</h4>
                      <p>{formatSyllabusClassSummary(conflict.syllabusActivity)}</p>
                    </aside>
                  )}
                </div>
                <div className="conflict-choices">
                  <div className="conflict-option">
                    <strong>Timetable:</strong> {formatTimetableSummary(conflict.timetableMeetings)}
                  </div>
                  <div className="conflict-option">
                    <strong>Syllabus:</strong> {formatSyllabusClassSummary(conflict.syllabusActivity)}
                  </div>
                </div>
                <div className="form-actions">
                  <button
                    type="button"
                    onClick={() => onResolveConflict(conflict.id, 'timetable')}
                  >
                    Use timetable time
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => onResolveConflict(conflict.id, 'syllabus')}
                  >
                    Use syllabus time
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => onResolveConflict(conflict.id, 'both')}
                  >
                    Keep both
                  </button>
                </div>
              </div>
            );
          })()}

          {currentItem.kind === 'timetable-meeting' && (
            <div className="settings-stack">
              <div>
                <h3>Check timetable entry</h3>
                <p className="quiet">{currentItem.reason}</p>
              </div>
              {renderMeetingEditorFields(currentItem.meeting)}
            </div>
          )}

          {currentItem.kind === 'class-overlap' && (
            <div className="settings-stack">
              <div>
                <h3>Overlapping classes</h3>
                <p className="syllabus-issue" role="alert">
                  {currentItem.message}
                </p>
              </div>
              <div className="form-actions">
                {currentItem.blocks.map(block =>
                  block.timetableMeetingId ? (
                    <button
                      key={block.id}
                      type="button"
                      className="secondary"
                      onClick={() => openMeetingEditor(block.timetableMeetingId!)}
                    >
                      Edit {block.title}
                    </button>
                  ) : block.syllabusSourceId ? (
                    <button
                      key={block.id}
                      type="button"
                      className="secondary"
                      onClick={() => onInspectSyllabus(block.syllabusSourceId!)}
                    >
                      Edit {block.title}
                    </button>
                  ) : null
                )}
              </div>
            </div>
          )}

          {currentItem.kind === 'semester-bounds' && (
            <div className="settings-stack">
              <div>
                <h3>Class dates extend outside {s.semester.label}</h3>
                <p>{currentItem.message}</p>
              </div>
              <div className="form-actions">
                <button
                  type="button"
                  onClick={() =>
                    onAcceptBounds(currentItem.syllabusSourceId, currentItem.offeredBounds)
                  }
                >
                  Extend semester to {monthDay(currentItem.offeredBounds.start)} –{' '}
                  {monthDay(currentItem.offeredBounds.end)}
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => onInspectSyllabus(currentItem.syllabusSourceId)}
                >
                  Edit class dates in syllabus
                </button>
              </div>
            </div>
          )}

          {currentItem.kind === 'syllabus-question' && (() => {
            const syn = syllabusFileMap.get(currentItem.syllabusSourceId);
            return (
              <div className="settings-stack">
                <ResolutionQuestion
                  key={currentItem.id}
                  task={currentItem.task}
                  source={syn?.file}
                  preview={syn?.preview}
                  sourceUrl={syn ? sourceUrls[syn.id] : undefined}
                  aiAssistEnabled={aiAssistEnabled}
                  semester={s.semester}
                  onAnswer={answer => handleAnswerSyllabusQuestion(currentItem, answer)}
                  onDefer={
                    visibleItems.length > 1
                      ? () => setDeferredIds(prev => [...prev, currentItem.id])
                      : undefined
                  }
                  onOpenEditor={
                    currentItem.task.field !== 'date'
                      ? () => onInspectSyllabus(currentItem.syllabusSourceId)
                      : undefined
                  }
                />
              </div>
            );
          })()}

          {currentItem.kind === 'syllabus-blocker' && (
            <div className="settings-stack">
              <div>
                <h3>Review detail in {currentItem.courseLabel}</h3>
                <p className="syllabus-issue" role="alert">
                  {currentItem.message}
                </p>
              </div>
              <div className="form-actions">
                <button
                  type="button"
                  onClick={() => onInspectSyllabus(currentItem.syllabusSourceId)}
                >
                  Open syllabus editor
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {!currentItem && reconciled.optionalItems.length > 0 && !showOptional && (
        <div className="form-actions">
          <button type="button" className="secondary" onClick={() => setShowOptional(true)}>
            Review {reconciled.optionalItems.length} optional{' '}
            {reconciled.optionalItems.length === 1 ? 'detail' : 'details'}
          </button>
        </div>
      )}

      {/* Isolated recovery for failed timetable or syllabus files */}
      {(failedTimetable.length > 0 || failedSyllabi.length > 0) && (
        <div className="settings-stack">
          <h3>Files that could not be read</h3>
          {failedTimetable.map(item => (
            <article key={item.id} className="import-course-card state-error">
              <div className="import-course-head">
                <div className="import-course-title">
                  <h3>{item.file.name}</h3>
                  <small>Timetable source</small>
                </div>
                <span className="status-badge tone-error">Could not read</span>
              </div>
              <p role="alert">{item.error || 'Could not read this timetable file.'}</p>
              <div className="form-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => onRetryTimetableFile(item.id)}
                >
                  Retry
                </button>
                <label className="secondary file-replace-label">
                  Replace file
                  <input
                    type="file"
                    className="sr-only"
                    accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp,.pdf,.ics"
                    onChange={e => {
                      const next = e.target.files?.[0];
                      if (next) onReplaceTimetableFile(item.id, next);
                      e.target.value = '';
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="text-button danger"
                  onClick={() => onRemoveTimetableFile(item.id)}
                >
                  Remove
                </button>
              </div>
            </article>
          ))}
          {failedSyllabi.map(item => (
            <article key={item.id} className="import-course-card state-error">
              <div className="import-course-head">
                <div className="import-course-title">
                  <h3>{item.file.name}</h3>
                  <small>Syllabus source</small>
                </div>
                <span className="status-badge tone-error">Could not read</span>
              </div>
              <p role="alert">{item.error || 'Could not read this syllabus.'}</p>
              <div className="form-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => onRetrySyllabusFile(item.id)}
                >
                  Retry
                </button>
                <label className="secondary file-replace-label">
                  Replace file
                  <input
                    type="file"
                    className="sr-only"
                    accept=".pdf,.docx,.txt"
                    onChange={e => {
                      const next = e.target.files?.[0];
                      if (next) onReplaceSyllabusFile(item.id, next);
                      e.target.value = '';
                    }}
                  />
                </label>
                {/\.pdf$/i.test(item.file.name) && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => onManualSyllabusPdf(item.id)}
                  >
                    Enter details manually from PDF
                  </button>
                )}
                <button
                  type="button"
                  className="text-button danger"
                  onClick={() => onRemoveSyllabusFile(item.id)}
                >
                  Remove
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Unified courses summary — progressive disclosure, no redundant confirmation checkboxes */}
      {reconciled.courses.length > 0 && (
        <details className="workspace-section academic-courses" open={!currentItem}>
          <summary>Courses in your semester ({reconciled.courses.length})</summary>
          <div className="section-heading">
            <button
              type="button"
              className="secondary"
              onClick={() => openMeetingEditor(onAddManualMeeting())}
            >
              Add class
            </button>
          </div>
          <div className="import-queue">
            {reconciled.courses.map(course => {
              const primarySynId = course.syllabusSourceIds[0];
              const primarySyn = primarySynId ? syllabusFileMap.get(primarySynId) : undefined;
              const sourceBadges: string[] = [];
              if (course.sources.includes('timetable')) sourceBadges.push('Timetable');
              if (course.sources.includes('syllabus')) sourceBadges.push('Syllabus');
              if (course.sources.includes('manual')) sourceBadges.push('Manual');
              const titleText =
                course.code &&
                course.name &&
                timetableCodeKey(course.code) !== timetableCodeKey(course.name)
                  ? `${course.code} · ${course.name}`
                  : course.code || course.name || 'Untitled course';

              return (
                <article
                  key={course.key}
                  className={
                    'import-course-card ' +
                    (course.status === 'attention' ? 'state-attention' : '')
                  }
                >
                  <div className="import-course-head">
                    <div className="import-course-title">
                      <h3>{titleText}</h3>
                      <small>{sourceBadges.join(' + ')}</small>
                    </div>
                    <span
                      className={
                        'status-badge ' +
                        (course.status === 'attention' ? 'tone-warn' : 'tone-ok')
                      }
                    >
                      {course.status === 'attention'
                        ? `${course.blockerCount} to review`
                        : 'Ready'}
                    </span>
                  </div>

                  <div className="import-course-facts">
                    {primarySyn?.draft && course.assessmentsCount === 0 && <span>No assignments or tests found</span>}
                    <span>
                      {course.classes.length}{' '}
                      {course.classes.length === 1 ? 'class' : 'classes'}
                    </span>
                    <span>
                      {course.datedAssessmentsCount}{' '}
                      {course.datedAssessmentsCount === 1 ? 'deadline' : 'deadlines'}
                    </span>
                    {course.undatedCount > 0 && (
                      <span>
                        {course.undatedCount} without a date
                      </span>
                    )}
                    {course.contactsCount > 0 && (
                      <span>
                        {course.contactsCount}{' '}
                        {course.contactsCount === 1 ? 'contact' : 'contacts'}
                      </span>
                    )}
                    {course.exceptionsCount > 0 && (
                      <span>
                        {course.exceptionsCount}{' '}
                        {course.exceptionsCount === 1 ? 'break/cancellation' : 'breaks/cancellations'}
                      </span>
                    )}
                  </div>

                  {(course.classes.length > 0 || (primarySyn?.draft?.assessments.length ?? 0) > 0) && (
                    <details>
                      <summary>
                        Preview classes and assessments
                      </summary>
                      <ul className="import-course-preview-list">
                        {course.classes.map(block => (
                          <li key={block.id}>
                            <span>
                              {block.title}
                              {block.section ? ` (${block.section})` : ''}
                            </span>
                            <span>
                              {days[block.day - 1]} · {timeRange(block.startTime, block.endTime)}
                              {block.location ? ` · ${block.location}` : ''}
                            </span>
                          </li>
                        ))}
                        {primarySyn?.draft?.assessments
                          .filter(a => a.include !== false)
                          .map((a, idx) => (
                            <li key={`a-${idx}`}>
                              <span>{a.title}</span>
                              <span>
                                {[a.aggregate ? 'Grading group' : a.dueDate ? monthDay(a.dueDate) : a.dateOptions?.length ? 'Deadline needs review' :
                                  a.optional ? 'Optional' : a.deadlineStatus === 'unannounced' ? 'Date unannounced' :
                                  a.relativeDeadline ? relativeDeadlineLabel(a.relativeDeadline, shortDateLabel) :
                                    a.reviewDecisions?.date === 'left-open' ? 'Date to add later' : 'Date needs review',
                                a.weightPercent !== null ? `${a.weightPercent}%` : a.weightOptions?.length ? 'Weight needs review' : null]
                                  .filter(Boolean).join(' · ')}
                              </span>
                            </li>
                          ))}
                      </ul>
                    </details>
                  )}

                  {primarySyn?.draft && !s.syllabusImports?.some(item => item.key === primarySyn.preview?.importKey) &&
                    <MissingAssessmentForm item={primarySyn} onAdd={title => {
                      const index = primarySyn.draft!.assessments.length;
                      onUpdateSyllabus(primarySyn.id, item => item.draft ? {
                        ...item, draft: { ...item.draft, assessments: [...item.draft.assessments, { title, dueDate: null, weightPercent: null }] }
                      } : item);
                      setNewAssessmentId(`syllabus:${primarySyn.id}:date:${index}`);
                    }} />}

                  <div className="form-actions">
                    {primarySynId && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => onInspectSyllabus(primarySynId)}
                      >
                        Edit syllabus details
                      </button>
                    )}
                    {course.timetableMeetingIds.length > 0 ? (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => openMeetingEditor(course.timetableMeetingIds[0])}
                      >
                        Edit class times
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => openMeetingEditor(onAddManualMeeting(course.code))}
                      >
                        Add class time
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </details>
      )}

      {reconciled.courses.length === 0 && !reconciled.hasReading && (
        <div className="workspace-section">
          <p className="quiet">
            No timetable classes or syllabi have been added yet. You can go back to upload files,
            add classes manually, or continue to finish with an empty semester.
          </p>
          <div className="form-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => openMeetingEditor(onAddManualMeeting())}
            >
              Add a class manually
            </button>
          </div>
        </div>
      )}

      <div className="onboarding-footer">
        <div className="form-actions">
          <button type="button" className="secondary" onClick={onBack}>
            ← Back to syllabi
          </button>
          <button type="button" disabled={!reconciled.canCommit} onClick={onContinue}>
            Continue to preferences
          </button>
        </div>
        {!reconciled.canCommit && !reconciled.hasReading && (
          <small>
            {reconciled.requiredItems.length > 0
              ? `Resolve the ${reconciled.requiredItems.length} highlighted ${reconciled.requiredItems.length === 1 ? 'item' : 'items'} above to continue.`
              : 'Confirm the weekly timetable dates checkbox above to continue.'}
          </small>
        )}
      </div>
    </div>
  );
}
