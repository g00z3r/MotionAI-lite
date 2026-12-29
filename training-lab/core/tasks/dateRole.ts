// Task: classify each date mention in a document as a deadline, a release date,
// a teaching-schedule date, or other. Gold labels derive from verified records
// (or explicit mention labels); the baseline derives from the interpreter's draft.
import type { StudentContext } from '../../../shared/types';
import { academicTitleKey } from '../../../shared/syllabusReview';
import { syllabusDates } from '../../../server/features/academic/syllabusDates';
import type { LayoutFile, LayoutRow, Period } from '../interpreters';
import type { DraftRecord } from '../records';
import type { DateRole, LabEvidence, RecordKind, RecordValue, Verification } from '../schemas';
import { bigrams, boxesOverlap, words, type Featurized } from './common';
import { ruleSectionKind } from './sectionKind';

export interface DateMention {
  id: string; rowIndex: number; date: string; page: number; box?: LayoutRow['box'];
  text: string; before: string; after: string; previous: string; next?: string; heading: string; cellText: string; cellRole: string;
  pageFraction: number; isTable: boolean; datesInRow: number; position: number;
  /** Days the date lies before the period start or after its end (0 inside; absent in v1 datasets). */
  outsideDays?: number;
}
export interface DateRoleInput extends Omit<DateMention, 'id' | 'box'> {}

const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Character offset of the date's surface form in the row, or -1. */
export function surfaceIndex(text: string, date: string) {
  const [, m, d] = date.split('-').map(Number);
  const mon = monthNames[m - 1];
  const patterns = [
    new RegExp(`\\b${mon}[a-z]*\\.?\\s+0?${d}(?:st|nd|rd|th)?\\b`, 'i'),
    new RegExp(`\\b0?${d}(?:st|nd|rd|th)?\\s+${mon}[a-z]*\\b`, 'i'),
    new RegExp(`\\b${date}\\b`),
    new RegExp(`\\b0?${m}/0?${d}(?:/\\d{2,4})?\\b`),
    new RegExp(`\\b0?${d}/0?${m}(?:/\\d{2,4})?\\b`),
    new RegExp(`\\b${mon}[a-z]*\\.?\\s+\\d{1,2}\\s*(?:-|–|to)\\s*0?${d}\\b`, 'i'),
  ];
  for (const pattern of patterns) { const match = pattern.exec(text); if (match) return match.index; }
  return -1;
}

function cellRole(row: LayoutRow, cell?: LayoutRow['cells'][number]) {
  if (!cell || !row.tableColumns?.length) return 'none';
  return row.tableColumns.reduce((best, c) => Math.abs(c.x - cell.x) < Math.abs(best.x - cell.x) ? c : best).role;
}

const dayMs = 86_400_000;
export const daysOutside = (date: string, period: Period) => {
  const t = Date.parse(`${date}T00:00:00Z`), start = Date.parse(`${period.start}T00:00:00Z`), end = Date.parse(`${period.end}T00:00:00Z`);
  return t < start ? Math.round((start - t) / dayMs) : t > end ? Math.round((t - end) / dayMs) : 0;
};

export function dateMentions(layout: LayoutFile, period: Period, term: string | null | undefined): DateMention[] {
  const state = { semester: { id: 'lab', label: 'lab', start: period.start, end: period.end } } as StudentContext;
  const out: DateMention[] = [];
  const pages = Math.max(1, layout.pages || 1);
  layout.rows.forEach((row, rowIndex) => {
    if (row.furniture) return;
    const { dates } = syllabusDates(row.text, term ?? null, state, true);
    if (!dates.length) return;
    const previous = layout.rows.slice(Math.max(0, rowIndex - 3), rowIndex).filter(r => !r.furniture && r.page === row.page).map(r => r.text).join(' \n ').slice(-300);
    const next = layout.rows.slice(rowIndex + 1, Math.min(layout.rows.length, rowIndex + 3)).filter(r => !r.furniture && r.page === row.page).map(r => r.text).join(' \n ').slice(0, 220);
    for (const date of dates) {
      const at = surfaceIndex(row.text, date);
      const before = at < 0 ? '' : row.text.slice(Math.max(0, at - 80), at);
      const after = at < 0 ? '' : row.text.slice(at, at + 80);
      let offset = 0;
      const cell = at < 0 ? undefined : row.cells.find(c => { const start = row.text.indexOf(c.text, offset); offset = Math.max(offset, start); return start >= 0 && start <= at && at < start + c.text.length + 1; });
      out.push({
        id: `${rowIndex}:${date}`, rowIndex, date, page: row.page, box: row.box, text: row.text.slice(0, 600), before, after, previous, next,
        heading: (row.heading ?? '').slice(0, 200), cellText: (cell?.text ?? '').slice(0, 200), cellRole: cellRole(row, cell),
        pageFraction: layout.pages ? row.page / pages : rowIndex / Math.max(1, layout.rows.length), isTable: row.method === 'table',
        datesInRow: dates.length, position: at < 0 ? -1 : at / Math.max(1, row.text.length), outsideDays: daysOutside(date, period),
      });
    }
  });
  return out;
}

interface GoldRecord { id: string; kind: RecordKind; value: RecordValue; evidence: LabEvidence[]; verification?: Verification }

const evidenceTouches = (evidence: LabEvidence[], mention: DateMention) => evidence.some(e =>
  e.rowIndex === mention.rowIndex || (e.page === mention.page && boxesOverlap(e.box, mention.box))
  || (e.text.length > 15 && (mention.text.includes(e.text.slice(0, 60)) || e.text.includes(mention.text.slice(0, 60)))));
/** The record's title appears in the date's row, or (for prose/detail layouts) in the few rows just above it. */
const titleInRow = (title: unknown, mention: DateMention) => {
  const key = academicTitleKey(String(title ?? ''));
  return key.length >= 4 && (academicTitleKey(mention.text).includes(key) || academicTitleKey(mention.previous).includes(key));
};

/**
 * Role implied by a set of records. `complete` means every dated record was reviewed,
 * so an unexplained date outside a schedule can be labeled 'other'.
 */
export function deriveDateRole(mention: DateMention, records: GoldRecord[], complete: boolean): { label: DateRole; records: string[] } | undefined {
  const linked = (r: GoldRecord) => evidenceTouches(r.evidence, mention) || titleInRow(r.value.title, mention);
  const deadline = records.filter(r => r.kind === 'assessment' && r.value.dueDate === mention.date && linked(r));
  if (deadline.length) return { label: 'deadline', records: deadline.map(r => r.id) };
  const release = records.filter(r => r.kind === 'assessment' && r.value.releaseDate === mention.date && linked(r));
  if (release.length) return { label: 'release', records: release.map(r => r.id) };
  const schedule = records.filter(r => (r.kind === 'exception' && String(r.value.startDate) <= mention.date && mention.date <= String(r.value.endDate ?? r.value.startDate)
    || r.kind === 'activity' && (r.value.startDate === mention.date || r.value.endDate === mention.date)) && evidenceTouches(r.evidence, mention));
  if (schedule.length) return { label: 'teaching-schedule', records: schedule.map(r => r.id) };
  if (/^\s*(?:week|wk\.?|class|lecture|session)\s*#?\s*\d+\b/i.test(mention.text) ||
      mention.cellRole === 'scheduleDate' ||
      ruleSectionKind({ heading: mention.heading, body: mention.text, position: mention.pageFraction }) === 'schedule') return undefined;
  return complete ? { label: 'other', records: [] } : undefined;
}

export const baselineDateRole = (mention: DateMention, draft: DraftRecord[]) => deriveDateRole(mention, draft, true)?.label ?? 'other';

export function mentionInput(m: DateMention): DateRoleInput {
  const { id: _id, box: _box, ...input } = m;
  return input;
}

const cue = (text: string, prefix: string) => [
  /\b(?:due|deadline|submit(?:ted|ssion)?|hand(?:ed)? in|closes?|closing)\b/i.test(text) && `${prefix}due`,
  /\b(?:by|before)\b/i.test(text) && `${prefix}by`,
  /\b(?:release[ds]?|available|posted|distributed|assigned|opens?|opening|handed out|made available)\b/i.test(text) && `${prefix}release`,
  /\b(?:lecture|class(?:es)?\s+(?:begin|start|end|resume)|week\s*\d+|tutorial|lab|seminar|holiday|reading week|break|recess|no class(?:es)?)\b/i.test(text) && `${prefix}schedule`,
  /\b(?:exam|test|midterm|quiz|final|assignment|essay|project|paper|report|presentation)\b/i.test(text) && `${prefix}assess`,
  /\b(?:opt[- ]?out|withdraw(?:al)?|drop date|fee adjustment|refund|create an account|access(?:ing)? your|immediate access|textbook|bookstore|vaccine|vaccination)\b/i.test(text) && `${prefix}admin`,
  /\b(?:effective|revised|version|updated|senate|approved by|copyright|recognized as|honours|survivors|residential school|truth and reconciliation)\b/i.test(text) && `${prefix}meta`,
  /\b(?:leading to|cover(?:s|ing)? material|lectures?\s*(?:\([^)]+\)\s*)?from|material since|questions from|until|through)\b/i.test(text) && `${prefix}scope`,
  /\b(?:exam(?:ination)? period|do not make plans|travel during)\b/i.test(text) && `${prefix}examperiod`,
  /https?:\/\/|www\./i.test(text) && `${prefix}url`,
  /\b(?:11:5[059]|23:5[059])\s*(?:[ap]\.?m\.?)?\b|\bmidnight\b/i.test(text) && `${prefix}eod`,
  /\b\d{1,2}:\d{2}\s*(?:[ap]\.?m\.?)?\b|\b\d{1,2}\s*[ap]\.?m\.?\b/i.test(text) && `${prefix}clock`,
  /\d+(?:\.\d+)?\s*%/.test(text) && `${prefix}pct`,
].filter((v): v is string => !!v);

export const dateRoleNumeric = ['pageFraction', 'isTable', 'datesInRow', 'position', 'rowLength', 'outsidePeriod', 'yearFar', 'hasClock'];

// Distinguish term-shift (15-260d, often caused by mis-inferred academicPeriod) from truly out-of-year/historical dates (>300d).
const outsideBucket = (days: number) => days === 0 ? 'in' : days <= 14 ? 'edge' : days <= 260 ? 'termshift' : 'yearfar';

export const dateRoleFieldWeights: Record<string, number> = {
  L: 1.3, R: 1.1, LB: 1.25, RB: 1.0, L2: 1.2,
  CUE: 1.4, CUEL: 1.35, CUEW: 1.1, CUEP: 0.7, CUEH: 0.7,
  COL: 1.1, SEC: 0.9, OUT: 0.85,
  C: 0.9, H: 0.75, W: 0.8, P: 0.55, N: 0.45,
};

export function featurizeDateRole(input: DateRoleInput): Featurized {
  const before = words(input.before).slice(-8);
  const after = words(input.after).slice(1, 9);
  const headingWords = words(input.heading);
  const prevWords = words(input.previous).slice(-14);
  const nextWords = input.next ? words(input.next).slice(0, 10) : [];
  const secKind = ruleSectionKind({ heading: input.heading, body: input.text, position: input.pageFraction });
  const outside = input.outsideDays ?? 0;
  const year = Number(input.date?.slice(0, 4) ?? 0);
  const yearFar = outside > 300 || (year > 0 && year < 2022) ? 1 : 0;
  const hasClock = /\b\d{1,2}:\d{2}\s*(?:[ap]\.?m\.?)?\b|\b\d{1,2}\s*[ap]\.?m\.?\b|\bmidnight\b/i.test(input.after)
    || /\b\d{1,2}:\d{2}\s*(?:[ap]\.?m\.?)?\b|\b\d{1,2}\s*[ap]\.?m\.?\b/i.test(input.text) ? 1 : 0;

  // Check if local window right before/after signals a scope/admin date despite an assessment word elsewhere in the row.
  const localSpan = `${input.before} ${input.after}`;
  const isSingleDayTimedWindow = input.datesInRow === 1
    && /\b\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?\s*[-–—]+\s*\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?\b/i.test(input.text)
    && /\b(?:open|available|quiz|exam|test|midterm)\b/i.test(input.text);
  const specialCues: string[] = [
    ...cue(input.before, 'CUEL:'),
    ...cue(input.after, 'CUE:after_'),
    ...cue(input.text, 'CUEW:'),
    ...cue(input.heading, 'CUEH:'),
    ...cue(input.previous, 'CUEP:'),
  ];
  if (/\b(?:from|between)\s*$/i.test(input.before.trim()) || /^\s*(?:through|to|-|–|until)\b/i.test(input.after.slice(12))) {
    specialCues.push('CUE:range_bound');
  }
  if (/\b(?:leading to|till|through)\s*$/i.test(input.before.trim())) {
    specialCues.push('CUE:scope_end');
  }
  if (year > 0 && year < 2022) specialCues.push('CUE:historical_year');
  if (input.datesInRow >= 2 && input.position >= 0 && input.position < 0.45) specialCues.push('CUE:first_of_multi');
  if (input.datesInRow >= 2 && input.position >= 0.45) specialCues.push('CUE:later_of_multi');
  if (isSingleDayTimedWindow) {
    specialCues.push('CUE:single_day_timed_window');
  } else {
    if (/\b(?:open(?:s|ed)?|available|posted|released?|assigned)\b/i.test(localSpan)) specialCues.push('CUE:local_release');
  }
  if (/\b(?:due|closes?|submit(?:ted|ssion)?|deadline|complete by)\b/i.test(localSpan)) specialCues.push('CUE:local_due');
  if (/\b(?:opt[- ]?out|withdraw|effective|revised|version|senate|vaccine|access)\b/i.test(localSpan)) specialCues.push('CUE:local_other');
  if (/\b(?:for example|for instance|e\.g\.|suppose|if an assignment|if a student|prior to the midterm|prior to the exam)\b/i.test(`${input.previous} ${input.text}`)) specialCues.push('CUE:hypothetical_or_scope');
  if (!isSingleDayTimedWindow && /\b(?:release\s*(?:date|:|assignment)|topics?\s+assigned|will be posted|posted\s+(?:on|by)|window to complete from|available:)\b/i.test(input.before)) specialCues.push('CUE:before_explicit_release');
  if (!isSingleDayTimedWindow && /\b(?:release\s+(?:assignment|lab|quiz|project)|topics?\s+assigned|will be posted|assigned\s*\((?:mon|tue|wed|thu|fri))/i.test(input.text)) specialCues.push('CUE:text_explicit_release');
  if (/\b(?:open\s+until|complete\s+by|must be completed before|submission deadline|peer review deadline|due:|closes?\s+(?:on|at)?)\b/i.test(input.before)) specialCues.push('CUE:before_explicit_due');
  // Multi-day open/close windows: distinguish opening date (release) from closing date (deadline)
  if (input.datesInRow >= 2 && /\b(?:open(?:s|ed)?|available|release[ds]?|posted|assigned|starts?)\b/i.test(input.text)) {
    if (/\b(?:closes?|ends?|complete by|due|until|[-–—]|to)\s*(?:\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?\s*)?$/i.test(input.before.trim())) {
      specialCues.push('CUE:multi_window_close');
    } else if (input.position >= 0 && input.position < 0.55) {
      specialCues.push('CUE:multi_window_open');
    }
  }
  // Dual-column assignment tables where header row lists both release/assigned/posted and due/deadline
  const prevHasReleaseCol = /\b(?:assigned|posted|release[ds]?|available|opens?)\b/i.test(input.previous);
  const prevHasDueCol = /\b(?:due|deadline|closes?)\b/i.test(input.previous);
  if (input.datesInRow >= 2 && prevHasReleaseCol && prevHasDueCol) {
    specialCues.push('CUE:prev_dual_release_due');
    if (input.position >= 0 && input.position < 0.52) specialCues.push('CUE:dual_col_first');
    else if (input.position >= 0.52) specialCues.push('CUE:dual_col_second');
  }
  // Academic sessional calendar & non-instructional schedule vs exam-period/deferred/policy windows
  if (/\b(?:classes?\s+(?:begin|start|end|resume)|last day of\b.{0,20}\bclasses|non-instructional day|statutory holiday|winter break|fall break|spring break|reading week|midterm recess|no class(?:es)?|flipped class)\b/i.test(`${input.previous} ${input.text}`)) {
    specialCues.push('CUE:sessional_schedule');
  }
  if (/\b(?:(?:formal|final|scheduled|official)\s+exam(?:ination)?\s+period|exam period|deferred\s+(?:final\s+)?(?:exam|test)|make[- ]?up\s+(?:exam|test)|last day (?:for|to)\s+(?:academic\s+)?withdraw|drop date|approved by senate)\b/i.test(`${input.previous} ${input.text}`)) {
    specialCues.push('CUE:calendar_window_or_policy');
  }
  // Detect single-sitting time windows where the same date appears twice (e.g. "Jan 29 12:30 Jan 29 13:20") or "open 6am-11pm Oct 20"
  const surfaceMon = monthNames[Number(input.date?.split('-')[1] ?? 1) - 1];
  const surfaceDay = Number(input.date?.split('-')[2] ?? 0);
  if (surfaceMon && surfaceDay) {
    const dupMatches = input.text.match(new RegExp(`\\b${surfaceMon}[a-z]*\\.?\\s+0?${surfaceDay}\\b`, 'gi'));
    if ((dupMatches?.length ?? 0) >= 2) specialCues.push('CUE:same_date_twice');
  }
  if (/\bopen\s+\d{1,2}(?::\d{2})?\s*[ap]m\s*[-–—]+\s*\d{1,2}(?::\d{2})?\s*[ap]m\b/i.test(input.text)) specialCues.push('CUE:same_day_window');

  const tokens = [
    ...before.map(t => `L:${t}`),
    ...after.map(t => `R:${t}`),
    ...before.slice(-2).map(t => `L2:${t}`),
    ...bigrams(before.slice(-6), 'LB:'),
    ...bigrams(after.slice(0, 6), 'RB:'),
    ...words(input.text).map(t => `W:${t}`),
    ...headingWords.map(t => `H:${t}`),
    ...words(input.cellText).map(t => `C:${t}`),
    ...prevWords.map(t => `P:${t}`),
    ...nextWords.map(t => `N:${t}`),
    `COL:${input.cellRole}`,
    `SEC:${secKind}`,
    `OUT:${outsideBucket(outside)}`,
    ...specialCues,
  ];
  return {
    tokens,
    numeric: [
      input.pageFraction,
      input.isTable ? 1 : 0,
      Math.min(10, input.datesInRow),
      input.position,
      Math.log1p(input.text.length),
      Math.log1p(Math.min(3650, outside)),
      yearFar,
      hasClock,
    ],
  };
}
