import { useEffect, useId, useRef, useState } from 'react';
import type { Availability, DraftActivity, StudentContext, SyllabusDraft, SyllabusResult } from '../../../shared/types';
import { isClassKind } from '../../../shared/academicCalendar';
import { reviewIssues, reviewedSemesterBounds } from '../../../shared/syllabusReview';
import { resolutionTasks } from '../../../shared/syllabusResolution';
import { defaultStudyWorkload } from '../../../shared/studyWorkload';
import { callService, services } from '../../api';
import type { EditorProps } from './Editors';
import { classWeekdays } from './RecurrenceFields';
import { SyllabusReview } from './SyllabusReview';
import { discardCourseSetup, loadCourseSetup, loadImportQueue, readCourseSource, saveImportQueue, type SavedCourseSetup, type SetupProgress } from './syllabusDraftStorage';
import { monthDay } from './workspaceDates';
import { TimetableImport } from './TimetableImport';

type QueueStatus = 'reading' | 'ready' | 'attention' | 'error' | 'saving' | 'saved';

interface QueueItem {
  id: string;
  file: File;
  status: QueueStatus;
  error?: string;
  preview?: SyllabusResult;
  draft?: SyllabusDraft;
  acceptedBounds?: { start: string; end: string };
  savedCourseId?: string;
  reused?: boolean;
  progress?: SetupProgress;
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXT = /\.(?:pdf|docx|txt)$/i;

const hasScheduleTimes = (row: DraftActivity) =>
  !!(row.schedule?.weekdays.length && row.schedule.startDate && row.schedule.endDate && row.schedule.startTime && row.schedule.endTime);

const formatClassSummary = (row: DraftActivity) =>
  hasScheduleTimes(row) && row.schedule
    ? `${row.title}: ${row.schedule.weekdays.map(d => classWeekdays[d - 1]).join('/')} ${row.schedule.startTime}–${row.schedule.endTime}`
    : `${row.title}: times not listed`;

function sanitizeDraftActivities(draft: SyllabusDraft): SyllabusDraft {
  return {
    ...draft,
    activities: draft.activities?.map(row =>
      isClassKind(row.kind) && !hasScheduleTimes(row) ? { ...row, schedule: undefined, confirmed: false } : row
    )
  };
}

function itemBlockers(item: QueueItem, s: StudentContext, allItems: QueueItem[]): string[] {
  if (!item.draft) return [];
  if (item.preview?.importKey && s.syllabusImports?.some(receipt => receipt.key === item.preview?.importKey)) return [];
  const clean = sanitizeDraftActivities(item.draft);
  const offeredBounds = reviewedSemesterBounds(clean, s.semester);
  const extension = offeredBounds && offeredBounds.start === item.acceptedBounds?.start && offeredBounds.end === item.acceptedBounds?.end
    ? item.acceptedBounds : undefined;
  const semester = { ...s.semester, ...extension };
  const blockers = resolutionTasks(clean, semester, [...s.courses.map(course => course.code), ...otherBatchCodes(item,allItems)])
    .filter(task => task.required).map(task => task.question);
  if (item.progress?.courseId) blockers.push('Confirm the update from the course review.');
  if (offeredBounds && !extension) {
    blockers.push(`Confirmed classes run ${offeredBounds.start} to ${offeredBounds.end} (outside ${s.semester.start}–${s.semester.end}).`);
  }
  for (const issue of reviewIssues(clean, { semester })) {
    if (issue.blocking) blockers.push(issue.message);
  }
  return blockers;
}

function otherBatchCodes(item: QueueItem, queue: QueueItem[]) {
  return queue.flatMap(other => other.id !== item.id && other.status !== 'saved' && other.draft?.courseCode ? [other.draft.courseCode] : []);
}

const quickHoursPresets: readonly {
  id: 'later' | 'afternoons' | 'evenings' | 'mornings';
  label: string;
  description: string;
  windows: () => Availability[];
}[] = [
  { id: 'later', label: 'Set up later in Settings', description: 'Keep study hours blank for now — add them anytime.', windows: () => [] },
  {
    id: 'afternoons', label: 'Weekday afternoons', description: 'Mon–Fri, 2:00 PM – 5:00 PM',
    windows: () => [1, 2, 3, 4, 5].map(weekday => ({ id: crypto.randomUUID(), weekday, startTime: '14:00', endTime: '17:00' }))
  },
  {
    id: 'evenings', label: 'Weekday evenings', description: 'Mon–Fri, 6:00 PM – 9:00 PM',
    windows: () => [1, 2, 3, 4, 5].map(weekday => ({ id: crypto.randomUUID(), weekday, startTime: '18:00', endTime: '21:00' }))
  },
  {
    id: 'mornings', label: 'Weekday mornings', description: 'Mon–Fri, 9:00 AM – 12:00 PM',
    windows: () => [1, 2, 3, 4, 5].map(weekday => ({ id: crypto.randomUUID(), weekday, startTime: '09:00', endTime: '12:00' }))
  }
];

const pacePresets = [
  { label: 'Light · 6 hours / week', minutes: 360 },
  { label: 'Moderate · 10 hours / week', minutes: 600 },
  { label: 'Balanced · 12 hours / week', minutes: 720 },
  { label: 'Intensive · 20 hours / week', minutes: 1200 }
];

export function OnboardingFlow({
  editor,
  mode,
  onComplete,
  onAddManual,
  onSkip
}: {
  editor: EditorProps;
  mode: 'onboarding' | 'import';
  onComplete: (savedCourseIds: string[]) => void;
  onAddManual: () => void;
  onSkip: () => void;
}) {
  const { s, save, dirty, refresh } = editor;
  const [step, setStep] = useState<'upload' | 'review' | 'timetable' | 'preferences'>('upload');
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [useSemesterYear, setUseSemesterYear] = useState(false);
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [restored, setRestored] = useState<SavedCourseSetup>();
  const [queueLoaded, setQueueLoaded] = useState(false);
  const [storageWarning, setStorageWarning] = useState(false);
  const draftWrites = useRef(Promise.resolve());
  const writeGeneration = useRef(0);
  const migratingLegacy = useRef(false);
  const [editingTerm, setEditingTerm] = useState(false);
  const [batchSaving, setBatchSaving] = useState(false);
  const [batchMessage, setBatchMessage] = useState('');
  const [savedIds, setSavedIds] = useState<string[]>([]);

  // Step 3 optional preference state
  const [hoursPreset, setHoursPreset] = useState<'later' | 'afternoons' | 'evenings' | 'mornings'>('later');
  const [weeklyMinutes, setWeeklyMinutes] = useState(s.profile.studyWorkload?.weeklyMinutes ?? defaultStudyWorkload.weeklyMinutes);
  const [studyPreference, setStudyPreference] = useState(s.profile.studyPreference);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const addMoreRef = useRef<HTMLInputElement>(null);
  const fileInputId = useId();
  const semesterId = s.semester.id;

  useEffect(() => {
    let active = true;
    void Promise.all([loadCourseSetup(semesterId),loadImportQueue(semesterId)]).then(([saved,batch]) => {
      if (!active) return;
      setRestored(saved);
      if (batch?.length) {
        setQueue(batch.map(item => ({...item,status:item.draft&&item.preview?'ready':'error',error:item.error??(!item.preview?'Reading was interrupted. Try the file again.':undefined)})));
        setStep('review');
      }
    }).catch(()=>{if(active)setStorageWarning(true);}).finally(()=>{if(active)setQueueLoaded(true);});
    return () => { active = false; };
  }, [semesterId]);

  useEffect(()=>{
    if(!queueLoaded)return;
    const generation=++writeGeneration.current;
    const includesLegacy=migratingLegacy.current;
    const unfinished=queue.filter(item=>item.status!=='saved').map(({id,file,preview,draft,progress,acceptedBounds,error})=>({id,file,preview,draft,progress,acceptedBounds,error}));
    draftWrites.current=draftWrites.current.catch(()=>{}).then(async()=>{
      if(generation!==writeGeneration.current)return;
      await saveImportQueue(semesterId,unfinished);
      if(includesLegacy&&migratingLegacy.current){
        await discardCourseSetup(semesterId);
        migratingLegacy.current=false;
      }
      if(generation===writeGeneration.current)setStorageWarning(false);
    }).catch(()=>{if(generation===writeGeneration.current)setStorageWarning(true);});
  },[queue,queueLoaded,semesterId]);

  // Keep dirty flag accurate while unsaved drafts are in the review queue.
  const hasUnsavedWork = queue.some(item => item.status !== 'saved' && item.status !== 'error');
  useEffect(() => {
    dirty(hasUnsavedWork && !inspectingId && storageWarning, 'bulk-onboarding');
    return () => { dirty(false, 'bulk-onboarding'); };
  }, [hasUnsavedWork, inspectingId, storageWarning]);

  async function processFile(itemId: string, file: File, manual = false) {
    setQueue(prev => prev.map(item => item.id === itemId ? { ...item, status: 'reading', error: undefined } : item));
    try {
      if (!ALLOWED_EXT.test(file.name)) {
        throw new Error('Unsupported file type. Choose a PDF, DOCX, or TXT syllabus.');
      }
      if (file.size > MAX_FILE_BYTES) {
        throw new Error('File is larger than 10 MB.');
      }
      const base64 = await readCourseSource(file);
      const preview = await callService('importSyllabus', {
        filename: file.name, pdfBase64: base64, useSemesterYear, manual
      });
      const draft = structuredClone(preview.draft!);
      setQueue(prev => prev.map(item => {
        if (item.id !== itemId) return item;
        const next: QueueItem = { ...item, preview, draft, status: 'ready', error: undefined };
        const blockers = itemBlockers(next, s, prev);
        return { ...next, status: blockers.length ? 'attention' : 'ready' };
      }));
    } catch (failure) {
      const text = failure instanceof Error ? failure.message : 'Could not read this syllabus.';
      setQueue(prev => prev.map(item => item.id === itemId
        ? { ...item, status: 'error', error: text.replace(/^[A-Z_]+: /, '') }
        : item));
    }
  }

  function addFiles(files: FileList | File[]) {
    const list = Array.from(files);
    if (!queueLoaded || !list.length) return;
    const entries: QueueItem[] = list.map(file => ({
      id: crypto.randomUUID(),
      file,
      status: 'reading'
    }));
    setQueue(prev => [...prev, ...entries]);
    setStep('review');
    setBatchMessage('');
    for (const entry of entries) {
      void processFile(entry.id, entry.file, false);
    }
  }

  function updateItem(id: string, updater: (item: QueueItem) => QueueItem) {
    setQueue(prev => prev.map(item => {
      if (item.id !== id) return item;
      const updated = updater(item);
      if (updated.status === 'saved' || updated.status === 'reading' || updated.status === 'saving') return updated;
      if (!updated.draft) return updated;
      const blockers = itemBlockers(updated, s, prev);
      return { ...updated, status: blockers.length ? 'attention' : 'ready' };
    }));
  }

  function removeItem(id: string) {
    setQueue(prev => {
      const next = prev.filter(item => item.id !== id);
      if (!next.length) setStep('upload');
      return next;
    });
  }

  function resumeRestoredDraft() {
    if (!restored) return;
    migratingLegacy.current=true;
    const id = crypto.randomUUID();
    const item: QueueItem = {
      id,
      file: restored.source.file,
      preview: restored.preview,
      draft: structuredClone(restored.progress?.draft ?? restored.preview.draft!),
      acceptedBounds: restored.progress?.acceptedBounds,
      progress: restored.progress,
      status: 'ready'
    };
    setQueue(prev=>[...prev,item]);
    setStep('review');
    setInspectingId(id);
    setRestored(undefined);
  }

  async function saveCourseItem(item: QueueItem, latestContext: StudentContext): Promise<{ courseId: string; reused: boolean }> {
    if (!item.preview || !item.draft) throw new Error('Syllabus data is incomplete.');
    if(item.preview.semesterId!==latestContext.semester.id)throw new Error('The active semester changed. Return to the original semester to continue.');
    const blockers=itemBlockers(item,latestContext,[]);
    if(blockers.length)throw new Error('Review this course against the latest semester records before saving.');
    const clean = sanitizeDraftActivities(item.draft);
    const offeredBounds = reviewedSemesterBounds(clean, latestContext.semester);
    const extendSemester = offeredBounds && offeredBounds.start === item.acceptedBounds?.start && offeredBounds.end === item.acceptedBounds?.end
      ? item.acceptedBounds : undefined;
    const includedAssessments = clean.assessments.filter(a => a.include !== false);
    const includedActivities = (clean.activities || []).filter(a => a.include !== false);
    const result = await services.confirmSyllabus({
      importKey: item.preview.importKey!,
      sourceRevision: latestContext.revision,
      semesterId: latestContext.semester.id,
      filename: item.file.name,
      pdfBase64: await readCourseSource(item.file),
      extendSemester,
      draft: { ...clean, assessments: includedAssessments, activities: includedActivities }
    });
    return { courseId: result.courseId, reused: result.reused };
  }

  async function saveReadyCourses() {
    const candidates = queue.filter(item =>
      item.status !== 'saved' && item.status !== 'reading' && item.status !== 'error' && item.draft &&
      itemBlockers(item, s, queue).length === 0
    );
    if (!candidates.length) return;
    setBatchSaving(true);
    setBatchMessage('');
    const newlySaved: string[] = [];
    let failedCount = 0;
    try {
      await save(async () => {
        for (const candidate of candidates) {
          setQueue(prev => prev.map(row => row.id === candidate.id ? { ...row, status: 'saving', error: undefined } : row));
          try {
            const latest = await services.getStudentContext({});
            const result = await saveCourseItem(candidate, latest);
            newlySaved.push(result.courseId);
            setQueue(prev => prev.map(row => row.id === candidate.id
              ? { ...row, status: 'saved', savedCourseId: result.courseId, reused: result.reused, error: undefined }
              : row));
          } catch (failure) {
            failedCount++;
            const message = failure instanceof Error ? failure.message.replace(/^[A-Z_]+: /, '') : 'Could not save this course.';
            setQueue(prev => prev.map(row => row.id === candidate.id
              ? { ...row, status: 'attention', error: message }
              : row));
          }
        }
      }, () => newlySaved.length
        ? `${newlySaved.length} ${newlySaved.length === 1 ? 'course' : 'courses'} added to ${s.semester.label}.`
        : 'Review the highlighted course details.');
    } catch {
      // Save toast handles top-level errors.
    } finally {
      setBatchSaving(false);
    }

    const combinedSaved = [...savedIds, ...newlySaved];
    setSavedIds(combinedSaved);
    if (failedCount === 0 && queue.every(item => item.status === 'saved' || candidates.some(c => c.id === item.id))) {
      dirty(false, 'bulk-onboarding');
      if (mode === 'onboarding') {
        setStep('timetable');
      } else {
        onComplete(combinedSaved);
      }
    } else if (newlySaved.length > 0 && failedCount > 0) {
      setBatchMessage(`Saved ${newlySaved.length} ${newlySaved.length === 1 ? 'course' : 'courses'}. Review the remaining item below or continue to your semester.`);
    }
  }

  async function saveOptionalPreferences(skip: boolean) {
    if (skip) {
      onComplete(savedIds);
      return;
    }
    setSavingPrefs(true);
    try {
      const preset = quickHoursPresets.find(p => p.id === hoursPreset);
      const nextAvailability = preset && preset.id !== 'later' ? preset.windows() : s.availability;
      const baseWorkload = s.profile.studyWorkload ?? defaultStudyWorkload;
      await save(async () => {
        await services.saveStudyPreferences({
          profile: {
            name: s.profile.name,
            preferredSessionMinutes: s.profile.preferredSessionMinutes,
            studyPreference,
            classGapStudy: s.profile.classGapStudy,
            studyWorkload: { ...baseWorkload, weeklyMinutes },
            studyPlanning: s.profile.studyPlanning,
            workSchedule: s.profile.workSchedule
          },
          availability: nextAvailability
        });
      }, 'Preferences saved.');
      onComplete(savedIds);
    } catch {
      // Error surfaced via save toast.
    } finally {
      setSavingPrefs(false);
    }
  }

  // Full source-linked SyllabusReview view for a single item in the queue.
  const inspecting = inspectingId ? queue.find(item => item.id === inspectingId) : undefined;
  if (inspecting && inspecting.preview) {
    const initialProgress: SetupProgress = inspecting.progress ?? {
      draft: inspecting.draft ?? inspecting.preview.draft!,
      section: 'Resolve',
      advanced: false,
      checked: [],
      courseId: '',
      revision: inspecting.preview.sourceRevision ?? s.revision,
      acceptedBounds: inspecting.acceptedBounds
    };
    return <section className="onboarding-page is-wide">
      <div className="section-heading">
        <button type="button" className="secondary" onClick={() => setInspectingId(null)}>
          ← Back to uploaded syllabi
        </button>
        <span className="quiet">{inspecting.file.name}</span>
      </div>
      <div className="card setup-assistant workspace-section">
        <SyllabusReview
          s={s}
          preview={inspecting.preview}
          source={{ file: inspecting.file }}
          savedProgress={initialProgress}
          batchCodes={otherBatchCodes(inspecting,queue)}
          onProgress={progress => {
            updateItem(inspecting.id, row => ({
              ...row,
              draft: progress.draft,
              acceptedBounds: progress.acceptedBounds,
              progress
            }));
          }}
          save={save}
          refresh={refresh}
          dirty={value => dirty(value && storageWarning, 'syllabus-draft')}
          onSaved={courseId => {
            setQueue(prev => prev.map(row => row.id === inspecting.id
              ? { ...row, status: 'saved', savedCourseId: courseId, error: undefined }
              : row));
            setSavedIds(prev => [...prev, courseId]);
            setInspectingId(null);
          }}
        />
      </div>
    </section>;
  }

  const readyCount = queue.filter(item =>
    item.status !== 'saved' && item.status !== 'reading' && item.status !== 'error' && item.draft &&
    itemBlockers(item, s, queue).length === 0
  ).length;
  const readingCount = queue.filter(item => item.status === 'reading').length;
  const savedCount = queue.filter(item => item.status === 'saved').length;
  const stepsList = mode === 'onboarding'
    ? [
        { id: 'upload', label: 'Upload syllabi' },
        { id: 'review', label: 'Review courses' },
        { id: 'timetable', label: 'Timetable' },
        { id: 'preferences', label: 'Optional preferences' },
        { id: 'calendar', label: 'Semester calendar' }
      ]
    : [
        { id: 'upload', label: 'Upload syllabi' },
        { id: 'review', label: 'Review & save' }
      ];
  const currentStepIndex = stepsList.findIndex(item => item.id === step);

  return <section className="onboarding-page" aria-labelledby="onboarding-title">
    <div className="onboarding-hero">
      <div className="section-heading">
        <h1 id="onboarding-title" tabIndex={-1}>
          {mode === 'onboarding' ? `Set up ${s.semester.label}` : 'Import syllabi'}
        </h1>
        {mode === 'import' && <button type="button" className="secondary" onClick={onSkip}>Back to courses</button>}
      </div>
      <p>
        {mode === 'onboarding'
          ? 'Upload all of your course syllabi at once. Motion will put your confirmed classes and deadlines on the calendar — without adding study sessions automatically.'
          : `Upload one or more PDF, DOCX, or text syllabi for ${s.semester.label}.`}
      </p>
    </div>

    <nav aria-label="Setup steps">
      <ol className="onboarding-steps">
        {stepsList.map((item, idx) => (
          <li key={item.id} aria-current={idx === currentStepIndex ? 'step' : undefined} data-done={idx < currentStepIndex}>
            <span className="onboarding-step-num" aria-hidden="true">{idx < currentStepIndex ? '✓' : idx + 1}</span>
            <span>{item.label}</span>
          </li>
        ))}
      </ol>
    </nav>
    {storageWarning&&<p className="syllabus-issue" role="status">Draft storage is unavailable. Keep this page open until you save the courses.</p>}

    {step === 'upload' && <div className="settings-stack">
      {restored && <div className="schedule-notice">
        <div>
          <strong>Unfinished syllabus review found</strong>
          <p>{restored.source.file.name} is saved on this device.</p>
        </div>
        <div className="form-actions">
          <button type="button" onClick={resumeRestoredDraft}>Resume review</button>
          <button type="button" className="text-button" onClick={() => {
            void discardCourseSetup(semesterId).catch(() => {});
            setRestored(undefined);
          }}>Discard</button>
        </div>
      </div>}

      <div className="workspace-section">
        <label
          htmlFor={fileInputId}
          className={'bulk-dropzone' + (dragging ? ' dragging' : '')}
          onDragOver={event => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={event => {
            event.preventDefault();
            setDragging(false);
            if (event.dataTransfer.files?.length) addFiles(event.dataTransfer.files);
          }}
        >
          <strong>Drop your course syllabi here</strong>
          <span>Select one or multiple PDF, DOCX, or TXT files (up to 10 MB each).</span>
          <span className="dropzone-cta" aria-hidden="true">Choose syllabus files</span>
          <input
            id={fileInputId}
            ref={fileInputRef}
            className="sr-only"
            type="file"
            multiple
            disabled={!queueLoaded}
            accept=".pdf,.docx,.txt"
            onChange={event => {
              if (event.target.files?.length) addFiles(event.target.files);
              event.target.value = '';
            }}
          />
        </label>

        <details className="workspace-disclosure">
          <summary>Semester dates ({monthDay(s.semester.start)} – {monthDay(s.semester.end)}) &amp; import options</summary>
          <div className="disclosure-body">
            <label>
              <input type="checkbox" checked={useSemesterYear} onChange={e => setUseSemesterYear(e.target.checked)}/>
              Use {s.semester.start.slice(0, 4)} for syllabus dates that omit the year
            </label>
            {!editingTerm ? (
              <div>
                <button type="button" className="secondary" onClick={() => setEditingTerm(true)}>Edit semester dates</button>
              </div>
            ) : (
              <form className="edit-form" onSubmit={async event => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                try {
                  await save(() => services.updateSemester({
                    label: String(form.get('label')),
                    start: String(form.get('start')),
                    end: String(form.get('end'))
                  }), 'Semester dates updated.');
                  setEditingTerm(false);
                } catch {}
              }}>
                <div className="form-grid">
                  <label>Semester name<input name="label" maxLength={80} required defaultValue={s.semester.label}/></label>
                  <label>First day<input name="start" type="date" required defaultValue={s.semester.start}/></label>
                  <label>Last day<input name="end" type="date" required defaultValue={s.semester.end}/></label>
                </div>
                <div className="form-actions">
                  <button>Save dates</button>
                  <button type="button" className="secondary" onClick={() => setEditingTerm(false)}>Cancel</button>
                </div>
              </form>
            )}
          </div>
        </details>
      </div>

      <div className="onboarding-footer">
        <div className="form-actions">
          <button type="button" className="secondary" onClick={onAddManual}>Add a course manually</button>
          {mode === 'onboarding' && <button type="button" className="secondary" onClick={()=>setStep('timetable')}>Import a timetable</button>}
          {mode === 'onboarding' && (
            <button type="button" className="text-button" onClick={onSkip}>Skip to empty calendar</button>
          )}
        </div>
        <small>All processing stays local on your device.</small>
      </div>
    </div>}

    {step === 'review' && <div className="settings-stack">
      <div className="section-heading">
        <div>
          <h2>Review extracted courses</h2>
          <p className="quiet" role="status" aria-live="polite">
            {readingCount > 0
              ? `Reading ${readingCount} ${readingCount === 1 ? 'syllabus' : 'syllabi'}…`
              : `${queue.length} ${queue.length === 1 ? 'file' : 'files'} · ${savedCount} saved · ${readyCount} ready`}
          </p>
        </div>
        <div className="form-actions">
          <input
            ref={addMoreRef}
            type="file"
            multiple
            accept=".pdf,.docx,.txt"
            className="sr-only"
            aria-label="Add more syllabi"
            onChange={event => {
              if (event.target.files?.length) addFiles(event.target.files);
              event.target.value = '';
            }}
          />
          <button type="button" className="secondary" disabled={batchSaving} onClick={() => addMoreRef.current?.click()}>
            Add more syllabi
          </button>
        </div>
      </div>

      {batchMessage && <p className="syllabus-issue" role="status">{batchMessage}</p>}

      <div className="import-queue">
        {queue.map(item => {
          const clean = item.draft ? sanitizeDraftActivities(item.draft) : undefined;
          const blockers = item.status === 'saved' ? [] : itemBlockers(item, s, queue);
          const includedAssessments = clean ? clean.assessments.filter(a => a.include !== false) : [];
          const datedAssessments = includedAssessments.filter(a => a.dueDate && !a.aggregate && !a.optional);
          const otherItemsCount = includedAssessments.filter(a => !a.dueDate || a.aggregate || a.optional).length;
          const classes = clean ? (clean.activities || []).filter(row => row.include !== false && isClassKind(row.kind) && !row.optional) : [];
          const timedClasses = classes.filter(hasScheduleTimes);
          const allClassesConfirmed = timedClasses.length > 0 && timedClasses.every(row => row.confirmed);

          const cardTone = item.status === 'error' ? 'state-error'
            : item.status === 'saved' ? 'state-saved'
            : blockers.length > 0 || item.error ? 'state-attention'
            : '';

          return <article key={item.id} className={'import-course-card ' + cardTone}>
            <div className="import-course-head">
              <div className="import-course-title">
                <h3>
                  {item.draft?.courseCode || item.draft?.courseName
                    ? [item.draft.courseCode, item.draft.courseName].filter(Boolean).join(' · ')
                    : item.file.name}
                </h3>
                <small>{item.file.name}</small>
              </div>
              <div className="form-actions">
                {item.status === 'reading' && <span className="status-badge tone-accent"><span className="spinner" aria-hidden="true"/> Reading</span>}
                {item.status === 'saving' && <span className="status-badge tone-accent"><span className="spinner" aria-hidden="true"/> Saving</span>}
                {item.status === 'saved' && <span className="status-badge tone-ok">{item.reused ? 'Already imported' : 'Saved'}</span>}
                {item.status === 'error' && <span className="status-badge tone-error">Could not read</span>}
                {(item.status === 'ready' || item.status === 'attention') && (
                  blockers.length > 0 || item.error
                    ? <span className="status-badge tone-warn">Needs attention</span>
                    : <span className="status-badge tone-ok">Ready</span>
                )}
              </div>
            </div>

            {item.status === 'error' && <>
              <p role="alert">{item.error}</p>
              <div className="form-actions">
                <button type="button" className="secondary" onClick={() => void processFile(item.id, item.file, false)}>Retry</button>
                {/\.pdf$/i.test(item.file.name) && (
                  <button type="button" className="secondary" onClick={() => void processFile(item.id, item.file, true)}>
                    Enter details manually from PDF
                  </button>
                )}
                <button type="button" className="text-button danger" onClick={() => removeItem(item.id)}>Remove</button>
              </div>
            </>}

            {item.draft && item.status !== 'saved' && <>
              <div className="import-course-facts">
                <span>{datedAssessments.length} {datedAssessments.length === 1 ? 'deadline' : 'deadlines'} found</span>
                <span>{timedClasses.length} {timedClasses.length === 1 ? 'class schedule' : 'class schedules'} found</span>
                {otherItemsCount > 0 && <span>{otherItemsCount} undated or grouped {otherItemsCount === 1 ? 'item' : 'items'} (okay to leave for later)</span>}
              </div>

              {item.error && <p className="syllabus-issue" role="alert">{item.error}</p>}
              {!includedAssessments.length&&<p className="quiet">No assessments were extracted. Review this syllabus to add them.</p>}
              {item.draft.warnings.filter(warning=>/^(?:Document term|Term inferred|The syllabus gives)/.test(warning)).map(warning=><p key={warning} className="quiet">{warning}</p>)}

              {timedClasses.length > 0 && (
                <label>
                  <input
                    type="checkbox"
                    checked={allClassesConfirmed}
                    onChange={e => {
                      const confirmed = e.target.checked;
                      updateItem(item.id, row => ({
                        ...row,
                        draft: {
                          ...row.draft!,
                          activities: row.draft!.activities?.map(a =>
                            a.include !== false && isClassKind(a.kind) && !a.optional && hasScheduleTimes(a)
                              ? { ...a, confirmed } : a
                          )
                        }
                      }));
                    }}
                  />
                  <span>
                    Add class times to my calendar
                    <small> ({timedClasses.map(formatClassSummary).join(' · ')})</small>
                  </span>
                </label>
              )}

              {(datedAssessments.length > 0 || classes.length > 0) && (
                <details>
                  <summary>Preview extracted items ({datedAssessments.length + classes.length})</summary>
                  <ul className="import-course-preview-list">
                    {classes.map((c, idx) => (
                      <li key={'c-' + idx}>
                        <span>{c.title}</span>
                        <span>{hasScheduleTimes(c) ? `${c.schedule!.weekdays.map(d => classWeekdays[d - 1]).join('/')} ${c.schedule!.startTime}–${c.schedule!.endTime}` : 'Times missing'}</span>
                      </li>
                    ))}
                    {datedAssessments.map((a, idx) => (
                      <li key={'a-' + idx}>
                        <span>{a.title}</span>
                        <span>{monthDay(a.dueDate!)}{a.weightPercent !== null ? ` · ${a.weightPercent}%` : ''}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              <div className="form-actions">
                <button type="button" className="secondary" disabled={batchSaving} onClick={() => setInspectingId(item.id)}>
                  {blockers.length ? 'Review required details' : 'Review syllabus'}
                </button>
                <button type="button" className="text-button danger" disabled={batchSaving} onClick={() => removeItem(item.id)}>
                  Remove
                </button>
              </div>
            </>}

            {item.status === 'saved' && (
              <p className="quiet">Added to {s.semester.label}. You can edit assessments, classes, or documents anytime in Courses.</p>
            )}
          </article>;
        })}
      </div>

      <div className="onboarding-footer">
        <div className="form-actions">
          {readyCount > 0 && (
            <button type="button" disabled={batchSaving || readingCount > 0} onClick={() => void saveReadyCourses()}>
              {batchSaving ? 'Saving courses…' : `Save ${readyCount} ${readyCount === 1 ? 'course' : 'courses'} & continue`}
            </button>
          )}
          {readyCount === 0 && savedCount > 0 && (
            <button type="button" disabled={batchSaving} onClick={() => {
              if (mode === 'onboarding') setStep('timetable');
              else onComplete(savedIds);
            }}>
              {mode === 'onboarding' ? 'Continue' : 'Done'}
            </button>
          )}
          <button type="button" className="text-button" disabled={batchSaving} onClick={onAddManual}>
            Add a course manually
          </button>
        </div>
        {mode === 'onboarding' && savedCount === 0 && (
          <button type="button" className="text-button" disabled={batchSaving} onClick={onSkip}>
            Skip to empty calendar
          </button>
        )}
      </div>
    </div>}

    {step === 'timetable' && <div className="settings-stack">
      <p>Your syllabi tell us what you’re studying. Upload your timetable so Motion knows when you’re in class.</p>
      <TimetableImport s={s} save={save} onDone={()=>setStep('preferences')} onBack={()=>setStep('preferences')}/>
    </div>}

    {step === 'preferences' && <div className="settings-stack">
      <div className="workspace-section">
        <h2>Optional preferences</h2>
        <p className="settings-lead">
          All settings are optional and can be changed anytime in Settings. Your calendar will start with only your classes and deadlines — no automatic study sessions.
        </p>

        <form className="edit-form" onSubmit={event => { event.preventDefault(); void saveOptionalPreferences(false); }}>
          <fieldset>
            <legend>When do you usually study?</legend>
            <div className="mode-choices">
              {quickHoursPresets.map(option => (
                <label key={option.id} className="mode-choice">
                  <input
                    type="radio"
                    name="hours-preset"
                    value={option.id}
                    checked={hoursPreset === option.id}
                    onChange={() => setHoursPreset(option.id)}
                  />
                  <strong>{option.label}</strong>
                  <small>{option.description}</small>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="form-grid">
            <label>
              Weekly study pace
              <select value={weeklyMinutes} onChange={e => setWeeklyMinutes(Number(e.target.value))}>
                {pacePresets.map(p => <option key={p.minutes} value={p.minutes}>{p.label}</option>)}
              </select>
            </label>
            <label>
              Best time of day for focus
              <select value={studyPreference} onChange={e => setStudyPreference(e.target.value as typeof studyPreference)}>
                <option value="morning">Morning</option>
                <option value="afternoon">Afternoon</option>
                <option value="evening">Evening</option>
              </select>
            </label>
          </div>

          <div className="onboarding-footer">
            <div className="form-actions">
              <button disabled={savingPrefs}>{savingPrefs ? 'Saving…' : 'Save & open calendar'}</button>
              <button type="button" className="secondary" disabled={savingPrefs} onClick={() => void saveOptionalPreferences(true)}>
                Skip for now
              </button>
            </div>
            <small>You can adjust weekly hours, protected days, and study planning anytime in Settings.</small>
          </div>
        </form>
      </div>
    </div>}
  </section>;
}
