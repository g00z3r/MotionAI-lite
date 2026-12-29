import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { importerVersionHeader, apiVersion, apiVersionHeader } from '../shared/runtime';
import { syllabusImporterVersion } from '../server/features/academic/syllabus';

const PLAYWRIGHT_PATH =
  'file:///C:/Users/Anthony/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const EDGE_PATH = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const { chromium } = await import(PLAYWRIGHT_PATH);

const tmp = await mkdtemp(join(tmpdir(), 'motion-browser-reg-'));
const port = 3491;
const url = `http://127.0.0.1:${port}`;

// Write realistic syllabus fixtures to temp directory for browser file uploads
const csSyllabusPath = join(tmp, 'COMPSCI_3DB3_Fall2026.txt');
const crossSyllabusPath = join(tmp, 'POTH_305_Fall2026.txt');
const mathSyllabusPath = join(tmp, 'MATH_2X03_Fall2026.txt');

const csSyllabusText = [
  'COMPSCI 3DB3: Database Systems',
  'Fall 2026',
  'Instructor: Dr. Linnea Bergstrom (lbergstrom@university.edu)',
  'Teaching Assistant: Samira Patel <spatel@university.edu>',
  'Lectures: Tuesday and Thursday 13:30-14:20 in ITB 137',
  'Office hours: Tuesday 15:00-16:00 in ITB 210',
  'Office hours: Thursday 15:00-16:00 in ITB 210',
  '',
  'Course Evaluation',
  '- Cumulative Project, 40%, due October 16 and November 20',
  '- Field Reflection: 15%, due October 9',
  '- Field Reflection: 15%, due November 13',
  '- Final Exam: 30%, December 15',
].join('\n');

const crossSyllabusText = [
  'POTH 305 / PSYC 305: Experimental Design Statistics',
  'Fall 2026',
  'Instructor: Dr. Mohammad Darainy (mdarainy@university.edu)',
  'Lectures: Monday 09:30-11:20 in HOSMER 102',
  '',
  'Course Evaluation',
  '- Midterm Exam: 40%, October 19',
  '- Final Exam: 60%, December 14',
].join('\n');

const mathSyllabusText = [
  'MATH 2X03: Advanced Calculus',
  'Fall 2026',
  'Instructor: Dr. Priya Nair (pnair@university.edu)',
  '',
  'Grading Scheme',
  'Your final grade is automatically calculated using whichever scheme yields the higher result:',
  '',
  'Option A:',
  '- Assignments: best 5 of 6, worth 10%',
  '- Three midterms: 15% each',
  '- Final exam: 45%',
  '',
  'Option B:',
  '- Assignments: best 5 of 6, worth 10%',
  '- Best two of three midterms: 30% combined',
  '- Final exam: 60%',
  '',
  'Schedule of Assessments',
  '- Assignment 1: due September 18',
  '- Assignment 2: due October 2',
  '- Assignment 3: due October 16',
  '- Assignment 4: due October 30',
  '- Assignment 5: due November 13',
  '- Assignment 6: due November 27',
  '- Midterm 1: October 5',
  '- Midterm 2: November 2',
  '- Midterm 3: November 23',
  '- Final Exam: December 14',
].join('\n');

await writeFile(csSyllabusPath, csSyllabusText, 'utf8');
await writeFile(crossSyllabusPath, crossSyllabusText, 'utf8');
await writeFile(mathSyllabusPath, mathSyllabusText, 'utf8');

const api = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
  env: {
    ...process.env,
    DB_PATH: join(tmp, 'db.json'),
    UPLOAD_DIR: join(tmp, 'uploads'),
    PORT: String(port),
    MOTION_EMPTY_WORKSPACE: '1',
    NODE_ENV: 'production',
  },
  windowsHide: true,
  stdio: 'pipe',
});

let stderr = '';
api.stderr.on('data', chunk => { stderr += String(chunk); });

let browser: any;
try {
  // 1. Wait for server & verify running application uses the newly built implementation
  let health: any;
  let healthApiVersion: string | null = null;
  let healthImporterVersion: string | null = null;
  for (let i = 0; i < 80; i++) {
    if (api.exitCode !== null) throw new Error(`Server exited early: ${stderr}`);
    const res = await fetch(`${url}/api/health`).catch(() => null);
    if (res?.ok) {
      healthApiVersion = res.headers.get(apiVersionHeader);
      healthImporterVersion = res.headers.get(importerVersionHeader);
      health = await res.json();
      break;
    }
    await new Promise(r => setTimeout(r, 150));
  }
  assert.ok(health?.ok === true, 'Server health check failed');
  assert.equal(healthApiVersion, apiVersion, 'Running server apiVersion header must match built runtime');
  assert.equal(healthImporterVersion, syllabusImporterVersion(), 'Running server importerVersion header must match newly built importer');

  const distHtml = await readFile(resolve('dist/index.html'), 'utf8');
  const servedHtml = await (await fetch(url)).text();
  assert.equal(servedHtml, distHtml, 'Running server must serve the exact newly built dist/index.html bundle');

  browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(12000);

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg: any) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err: any) => pageErrors.push(err.message));

  const getContext = async () =>
    (await (await page.request.post(`${url}/api/services/getStudentContext`, { data: {} })).json()).data;

  // ==================== TEST A: FRESH DRAFT SEMESTER CREATION ====================
  await page.goto(url);
  await page.getByRole('heading', { name: /Confirm your semester dates/i }).waitFor();

  // Stage 1: Semester setup
  await page.getByLabel('Semester name').fill('Fall 2026');
  await page.getByLabel('First day of classes').fill('2026-09-01');
  await page.getByLabel('Last day of semester').fill('2026-12-20');
  await page.getByRole('button', { name: /Continue to timetable/i }).click();

  // Stage 2: Timetable (add manual classes with semantic alias "CS 3DB3" and cross-listed "PSYC 305")
  await page.getByText('Enter classes manually', { exact: true }).click();
  const addManual = async (code: string, dayLabel: string, start: string, end: string) => {
    await page.getByLabel('Course code').fill(code);
    await page.getByRole('combobox', { name: /^Day/ }).selectOption({ label: dayLabel });
    await page.getByLabel('Start time').fill(start);
    await page.getByLabel('End time').fill(end);
    await page.getByRole('button', { name: /Add class/i }).click();
  };
  await addManual('CS 3DB3', 'Tuesday', '13:30', '14:20');
  await addManual('CS 3DB3', 'Thursday', '13:30', '14:20');
  await addManual('PSYC 305', 'Monday', '09:30', '11:20');
  await page.getByRole('button', { name: /Continue to syllabi/i }).click();

  // Stage 3: Syllabi upload (fresh draft)
  const fileInput = page.locator('input[type="file"][accept=".pdf,.docx,.txt"]').first();
  await fileInput.setInputFiles([csSyllabusPath, crossSyllabusPath, mathSyllabusPath]);

  // Wait for all 3 syllabi to finish extracting
  await page.waitForFunction(() => {
    const badges = [...document.querySelectorAll('.import-course-card .status-badge')].map(el => el.textContent?.trim());
    return badges.filter(t => t === 'Extracted').length === 3;
  });

  // Verify semantic "Matches timetable" badges appear for COMPSCI 3DB3 and POTH 305
  const matchBadges = await page.locator('.import-course-card .status-badge', { hasText: 'Matches timetable' }).count();
  assert.equal(matchBadges, 2, 'Both COMPSCI 3DB3 (subject alias) and POTH 305 (cross-listed) should show Matches timetable');

  // ==================== TEST C: REIMPORT SAME DOCUMENT IN ONBOARDING ====================
  await fileInput.setInputFiles([csSyllabusPath]);
  await page.getByText(/Re-reading COMPSCI_3DB3_Fall2026\.txt/i).waitFor();
  await page.waitForFunction(() => {
    const cards = document.querySelectorAll('.import-course-card');
    const extracted = [...document.querySelectorAll('.import-course-card .status-badge')].filter(
      el => el.textContent?.trim() === 'Extracted'
    );
    return cards.length === 3 && extracted.length === 3;
  });

  // Stage 4: Academic review
  await page.getByRole('button', { name: /Continue to review/i }).click();
  await page.getByRole('heading', { name: 'Academic review' }).waitFor();

  // Verify ZERO unnecessary student actions ("Ready to continue" and 3 unified courses, not 5)
  await page.getByText('Ready to continue', { exact: true }).waitFor();
  const statusSummary = await page.locator('.onboarding-page [role="status"]', { hasText: /course/i }).first().innerText();
  assert.match(statusSummary, /3 courses/i, `Expected 3 unified courses, got: ${statusSummary}`);

  // Stage 5: Preferences & Finish
  const reviewContinue = page.getByRole('button', { name: /Continue to preferences/i });
  assert.equal(await reviewContinue.count(), 2, 'Review exposes Continue at both ends of the course list');
  await reviewContinue.last().click();
    await page.getByRole('button', { name: 'Skip for now', exact: true }).click();

  // Verify workspace loaded and database state is complete & accurate
  await page.waitForFunction(() => !document.querySelector('.onboarding-page'));
  const savedCtx = await getContext();
  assert.equal(savedCtx.courses.length, 3, 'Exactly 3 unified courses must be committed');
  assert.equal(savedCtx.sessions.length, 0, 'Fresh semester must not auto-generate study sessions');

  const mathCourse = savedCtx.courses.find((c: any) => c.code === 'MATH 2X03');
  assert.ok(mathCourse?.details?.gradingPolicy?.executable, 'MATH 2X03 executable Option A/B grading policy must persist');
  assert.equal(mathCourse.details.gradingPolicy.schemes.length, 2);

  const csCourse = savedCtx.courses.find((c: any) => c.code === 'COMPSCI 3DB3');
  assert.ok(csCourse, 'COMPSCI 3DB3 course must exist');
  assert.equal(csCourse.details?.people?.length, 2, 'Both instructor and TA contacts must persist');

  // ==================== TEST B: EXISTING STALE DRAFT AUTO-REFRESH ====================
  // Create a new empty semester and inject a stale pre-fix IndexedDB draft
  const winterRes = await page.request.post(`${url}/api/services/createSemester`, {
    data: { label: 'Winter 2027', start: '2027-01-05', end: '2027-04-20' },
  });
  const winterTerm = (await winterRes.json()).data;
  await page.request.post(`${url}/api/services/selectSemester`, { data: { id: winterTerm.id } });

  const winterSyllabusText = [
    'SOC 2B03: Qualitative Research',
    'Winter 2027',
    'Instructor: Prof. Marcus Vance (mvance@university.edu)',
    'Lectures: Monday 10:30-11:20 in KTH 104',
    'Lectures: Wednesday 11:30-12:20 in KTH 104',
    '',
    'Course Evaluation',
    '- Field Reflection: 25%, due February 12',
    '- Field Reflection: 25%, due March 12',
    '- Final Essay: 50%, due April 10',
  ].join('\n');

  // Seed IndexedDB with an OLD pre-fix draft (importerVersion: '13A-stale') that had a fake date conflict
  await page.evaluate(
    async ({ semesterId, text }: { semesterId: string; text: string }) => {
      const file = new File([text], 'SOC_2B03_Winter2027.txt', { type: 'text/plain' });
      const staleDraft = {
        version: 1,
        semesterId,
        stage: 'review',
        semesterConfirmed: true,
        useSemesterYear: false,
        timetableFiles: [],
        timetableMeetings: [],
        timetableSourceByMeetingId: {},
        useSemesterDatesForTimetable: false,
        syllabusFiles: [
          {
            id: 'stale-item-1',
            file,
            status: 'ready',
            importerVersion: '13A-stale',
            userEdited: false,
            preview: {
              course: { id: 'c1', code: 'SOC 2B03', name: 'Qualitative Research', color: '#6b4fbb', difficulty: 3, confidence: 3, currentGrade: 0, targetGrade: 85 },
              assessments: [],
              source: 'local',
              text,
              warnings: [],
              importKey: 'stale-key',
              draft: {
                courseCode: 'SOC 2B03',
                courseName: 'Qualitative Research',
                assessments: [
                  {
                    title: 'Field Reflection',
                    dueDate: null,
                    weightPercent: 25,
                    deadlineStatus: 'conflicting',
                    dateOptions: ['2027-02-12', '2027-03-12'],
                    quality: { status: 'conflicting', reasons: ['Stale pre-fix conflict'] },
                  },
                ],
                warnings: [],
              },
            },
            draft: {
              courseCode: 'SOC 2B03',
              courseName: 'Qualitative Research',
              assessments: [
                {
                  title: 'Field Reflection',
                  dueDate: null,
                  weightPercent: 25,
                  deadlineStatus: 'conflicting',
                  dateOptions: ['2027-02-12', '2027-03-12'],
                  quality: { status: 'conflicting', reasons: ['Stale pre-fix conflict'] },
                },
              ],
              warnings: [],
            },
          },
        ],
        conflictResolutions: {},
      };
      const db = await new Promise<IDBDatabase>((resolveDb, rejectDb) => {
        const req = indexedDB.open('motion-course-setup', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('drafts');
        req.onsuccess = () => resolveDb(req.result);
        req.onerror = () => rejectDb(req.error);
      });
      await new Promise<void>((resolveTx, rejectTx) => {
        const tx = db.transaction('drafts', 'readwrite');
        tx.objectStore('drafts').put(staleDraft, `unified:${semesterId}`);
        tx.oncomplete = () => resolveTx();
        tx.onabort = () => rejectTx(tx.error);
      });
      db.close();
    },
    { semesterId: winterTerm.id, text: winterSyllabusText }
  );

  // Reload browser — stale untouched draft must auto-refresh with 13B.2 and resolve the pre-fix conflict!
  await page.reload();
  await page.getByRole('heading', { name: 'Academic review' }).waitFor();
  await page.getByText('Ready to continue', { exact: true }).waitFor({ timeout: 12000 });

  assert.deepEqual(consoleErrors, [], `Unexpected browser console errors: ${consoleErrors.join('; ')}`);
  assert.deepEqual(pageErrors, [], `Unexpected browser page errors: ${pageErrors.join('; ')}`);

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        verifiedServer: { apiVersion: healthApiVersion, importerVersion: healthImporterVersion, bundleMatchesDist: true },
        freshDraft: { coursesCommitted: savedCtx.courses.length, autoStudySessions: savedCtx.sessions.length, unnecessaryActions: 0 },
        existingStaleDraft: { autoRefreshedToReady: true, staleConflictEliminated: true },
        reimportedDocument: { reReadInPlace: true, duplicateCards: 0 },
        consoleErrors: consoleErrors.length,
        pageErrors: pageErrors.length,
      },
      null,
      2
    )
  );
} finally {
  await browser?.close().catch(() => {});
  api.kill('SIGTERM');
  await rm(tmp, { recursive: true, force: true }).catch(() => {});
}
