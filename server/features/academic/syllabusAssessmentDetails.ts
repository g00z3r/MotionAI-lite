import type { DraftAssessment, RelativeDeadline } from '../../../shared/types';
import { academicTitleKey } from '../../../shared/syllabusReview';
import { syllabusPassageKind } from '../../../shared/syllabusEvidence';
import { rowEvidence, tableCellRole, type PdfRow } from './pdfLayout';
import { assessmentFromEvidence, gradingPolicy, tentativeDate } from './syllabusAssessments';
import { datePattern, unannounced } from './syllabusDates';

type ParseDates = Parameters<typeof assessmentFromEvidence>[3];
type Merge = (existing: DraftAssessment, incoming: DraftAssessment) => void;
const unsafe = /\b(?:due to|unless|except|depending|either|make[ -]?up|extensions?|late (?:work|submission|penalt)|academic accommodation|for example|if)\b/i;
const relativeMeeting = /\b(?:in|during|at|by the (?:beginning|end) of)\s+(?:(?:your|the|their|regular|scheduled)\s+)*(tutorial|lab(?:oratory)?|seminar|lecture|class)(?:\s+(?:session|meeting))?\b/i;
const weekStart = /\bweek\s+(?:of|beginning|starting)\s+/i;
const numberedWeek = /\bweek\s*#?\s*(\d{1,2})\b/i;

export function relativeAssessmentTiming(timing: string, parseDates: ParseDates): RelativeDeadline | undefined {
  if (unsafe.test(timing) || unannounced.test(timing) || /\b(?:before|after|following|next|previous|first|last|or)\b/i.test(timing)) return;
  const start = weekStart.exec(timing);
  const number = numberedWeek.exec(timing);
  const direct = timing.match(relativeMeeting)?.[1];
  const weekMeeting = timing.match(/\bweek\s*#?\s*\d{1,2}\s+(tutorial|lab(?:oratory)?|seminar|lecture|class)\b/i)?.[1];
  const meetingName = (direct ?? weekMeeting)?.toLowerCase().replace('laboratory', 'lab') as RelativeDeadline['meeting'];
  if (!start && !(number && Number(number[1]) > 0) && !meetingName) return;
  if (!start && datePattern.test(timing)) return;
  const tail = start ? timing.slice(start.index + start[0].length) : '';
  if (start && (!datePattern.test(tail) || (tail.search(datePattern) > 15))) return;
  const parsed = start && parseDates(tail);
  const weekOf = parsed && parsed.dates.length === 1 && !parsed.options.length ? parsed.dates[0] : undefined;
  return {
    meeting: meetingName,
    weekNumber: number && Number(number[1]) > 0 ? Number(number[1]) : undefined,
    weekOf,
    weekText: start && !weekOf ? datePattern.exec(tail)?.[0] : undefined,
  };
}

const titleWords = (title: string) => (title.toLowerCase().match(/[\p{L}\d]+/gu) ?? [])
  .filter(word => !/^(?:a|an|the|in|of|for|on|to|and)$/.test(word));
const assessmentWord = /^(?:assignments?|essay|paper|project|report|quiz|exam|examination|test|exercise|reflection|presentation|portfolio|proposal|discussion|attendance)$/;
const milestone = /\b(?:draft|outline|proposal|final|midterm|revision|part|phase|stage|first|second|third|[0-9]+)\b/gi;

const titleQualifier = /\s*\(\s*(?:pass\s*[/–-]\s*fail|p\s*\/\s*f|cr\s*\/\s*nc|credit\s*[/–-]\s*no\s+credit|individual|group|team|online|in[- ]class|in[- ]person|take[- ]home|open[- ]book|closed[- ]book|written|oral|cumulative|optional)\s*\)/gi;
export const stripTitleQualifiers = (title: string) => title.replace(titleQualifier, '').replace(/\s+/g, ' ').trim();

function titleVariant(summary: string, detail: string) {
  if (academicTitleKey(stripTitleQualifiers(summary)) === academicTitleKey(stripTitleQualifiers(detail))) return true;
  const a = titleWords(summary), b = titleWords(detail);
  const key = (title: string) => (title.toLowerCase().match(milestone) ?? []).sort().join(' ');
  const shared = b.filter(word => !assessmentWord.test(word));
  if (a.length !== b.length + 1 || shared.length < 2 || key(summary) !== key(detail)) return false;
  if (!b.some(word => assessmentWord.test(word) && a.includes(word))) return false;
  return a.some((_, index) => a.filter((_word, i) => index !== i).join(' ') === b.join(' '));
}

const weightedLead = /^\s*(?:[•▪●◦*–-]\s*)?(.{3,125}?)\s*(?:\s*[:@–—-]\s*|\s+\(?)\s*(\d{1,3}(?:\.\d+)?)\s*%\s*\)?\s*[:–—-]?\s*(.*)$/;
const explicitTiming = /^(?:\(?\s*(?:due(?:\s+date)?(?!\s+to\b)|deadline)\s*[:–-]?\s*)(.+)$/i;
const namedTiming = /^(.{3,125}?)\s+(?:is\s+|will be\s+)?(?:due(?:\s+date)?(?!\s+to\b)|must be submitted)\s*[:–-]?\s*(.+)$/i;
const clean = (text: string) => text.trim().replace(/^[•▪●◦*-]\s*/, '').replace(/[(:,\s]+$/, '');
const sameSource = (a: ReturnType<typeof rowEvidence>, b: ReturnType<typeof rowEvidence>) =>
  a.page === b.page && a.locator === b.locator && a.box?.x === b.box?.x && a.box?.y === b.box?.y && a.text === b.text;
const assessmentSection = /\b(?:assessments?|evaluation|grading|assignments?|deliverables|coursework)\b/i;
const dateAtStart = new RegExp(String.raw`^(?:on\s+|by\s+)?(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\w*\.?,?\s+)?(?:${datePattern.source})`, 'i');
const submissionPrefix = /^(?:on|through|via|in)\s+[\p{L}\w -]{2,35}?\s+(?:by|on|at)\s+(?:(?:\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?|noon|midnight)\s+on\s+)?/iu;
const timingPair = /^(?:(handed out|released|posted|available|opens?)|(?:lecture|tutorial|lab|seminar)\s+(?:takes place|is held))\s+(?:(?:on|from)\s+)?(.+?)[,;]\s*(?:due(?:\s+(?:on|by))?|deadline)\s*[:–-]?\s+(.+)$/i;

function nearby(row: PdfRow, next: PdfRow | undefined) {
  return !!next && !next.furniture && row.page === next.page && row.column === next.column &&
    row.box.y > next.box.y && row.box.y - next.box.y < Math.max(24, row.box.height * 2) &&
    Math.abs(row.box.x - next.box.x) <= 14;
}

function adjacentTimingPair(row: PdfRow, next: PdfRow | undefined, parseDates: ParseDates) {
  if (!next || next.furniture || next.cells.length !== 1 || row.column !== next.column ||
      Math.abs(row.box.x - next.box.x) > 14) return;
  const acrossPage = next.page === row.page + 1 && row.box.y <= 85 &&
    next.pageHeight !== undefined && next.box.y >= next.pageHeight - 105;
  if (!nearby(row, next) && !acrossPage) return;
  const pair = timingPair.exec(next.text.trim());
  if (!pair || unsafe.test(next.text) || !dateAtStart.test(pair[2]) || !dateAtStart.test(pair[3])) return;
  const earlier = parseDates(pair[2]);
  const due = parseDates(pair[3]);
  if (earlier.dates.length !== 1 || earlier.options.length || due.dates.length !== 1 || due.options.length ||
      earlier.dates[0] > due.dates[0]) return;
  return { due: pair[3], releaseDate: pair[1] ? earlier.dates[0] : undefined };
}

function teachingWeekStarts(rows: PdfRow[], parseDates: ParseDates) {
  const dates = new Map<number, Map<string, PdfRow>>();
  for (const [index, header] of rows.entries()) {
    const week = header.cells.find(cell => /^week(?:\s*(?:#|number))?$/i.test(cell.text.trim()));
    const start = header.cells.find(cell => /^week\s+(?:of|beginning|starting)$/i.test(cell.text.trim()));
    if (!week || !start) continue;
    let previous = header;
    for (const row of rows.slice(index + 1, index + 101)) {
      if (row.furniture) continue;
      if (row.page > header.page + 1 || row.heading !== header.heading || row.column !== header.column) break;
      if (previous.page === row.page && previous.box.y - row.box.y > Math.max(32, previous.box.height * 3)) break;
      if (row.cells.length === 1 && /^(?:course\s+)?(?:polic(?:y|ies)|grading|assessments?|office hours)\b/i.test(row.text)) break;
      previous = row;
      const weekValue = row.cells.find(cell => Math.abs(cell.x - week.x) < 24)?.text.trim();
      const dateValue = row.cells.find(cell => Math.abs(cell.x - start.x) < 24)?.text;
      if (!weekValue || !/^[1-9]\d?$/.test(weekValue) || !dateValue) continue;
      const parsed = parseDates(dateValue);
      if (parsed.dates.length !== 1 || parsed.options.length) continue;
      const number = Number(weekValue);
      const candidates = dates.get(number) ?? new Map();
      candidates.set(parsed.dates[0], row);
      dates.set(number, candidates);
    }
  }
  return dates;
}

export function linkAssessmentDetails(rows: PdfRow[], assessments: DraftAssessment[], parseDates: ParseDates, merge: Merge) {
  const weeks = teachingWeekStarts(rows, parseDates);
  for (const [index, row] of rows.entries()) {
    if (row.furniture || unsafe.test(row.heading ?? '') || gradingPolicy.test(row.text)) continue;
    const tableTitle = row.tableColumns && row.cells.find(cell => tableCellRole(row, cell) === 'title');
    const tableDate = row.tableColumns && row.cells.find(cell => tableCellRole(row, cell) === 'date');
    const parentheticalTail = (tail: string) => {
      const m = /^\(\s*([^)]{4,160})\)\s*$/.exec(tail.trim());
      return m && relativeAssessmentTiming(m[1], parseDates) ? m[1] : undefined;
    };
    const explicitCells = row.cells.flatMap<{lead?: RegExpExecArray; named?: RegExpExecArray}>(cell => {
      const lead = weightedLead.exec(cell.text);
      if (lead && (explicitTiming.test(lead[3]) || parentheticalTail(lead[3]))) return [{lead, named:undefined}];
      const named = namedTiming.exec(cell.text);
      return named ? [{lead:undefined, named}] : [];
    });
    const bullet = row.cells.length === 2 && /^[•▪●◦*–-]$/.test(row.cells[0].text.trim());
    const singleEntry = row.cells.length === 1 || bullet;
    const weighted = explicitCells.length === 1 ? explicitCells[0].lead :
      singleEntry ? weightedLead.exec(row.cells.at(-1)!.text) ?? undefined : undefined;
    const named = explicitCells.length === 1 ? explicitCells[0].named : undefined;
    const next = rows[index + 1];
    const standalone = !weighted?.[3] && !named && nearby(row, next) ? explicitTiming.exec(next.text) : undefined;
    const pair = weighted && !weighted[3] && !named && singleEntry && assessmentSection.test(row.heading ?? '')
      ? adjacentTimingPair(row, next, parseDates) : undefined;
    const examHeading = /^\s*(?:final|cumulative) exam(?:ination)?\s*(?::?\s*\d{1,3}(?:\.\d+)?\s*%|\(\s*\d{1,3}(?:\.\d+)?\s*%\s*\))?\s*:?\s*$/i.test(row.text);
    const examNotice = examHeading && nearby(row, next) && (unannounced.test(next.text) || /\bat the end of the term\b/i.test(next.text)) && /\b(?:exam|scheduled)\b/i.test(next.text);
    const label = clean(tableTitle && tableDate ? tableTitle.text : weighted?.[1] ?? named?.[1] ?? row.text);
    const rawTiming = tableTitle && tableDate ? tableDate.text :
      weighted?.[3] ? (explicitTiming.exec(weighted[3])?.[1] ?? parentheticalTail(weighted[3])) : named?.[2] ?? standalone?.[1] ?? pair?.due ?? (examNotice ? next.text : undefined);
    if (!rawTiming || !label || unsafe.test(rawTiming)) continue;
    const timing = rawTiming.replace(/\)\s*$/, '').trim();
    const weight = weighted ? Number(weighted[2]) : undefined;
    const exact = assessments.filter(item => !item.aggregate && academicTitleKey(item.title) === academicTitleKey(label));
    if (exact.length > 1) continue;
    const anchor = rowEvidence(row);
    const alias = weight !== undefined && (assessmentSection.test(row.heading ?? '') ||
      !!weighted && weighted[1] === weighted[1].toUpperCase())
      ? assessments.filter(item => item !== exact[0] && !item.aggregate && !item.parentTitle && item.weightPercent === weight &&
        !item.weightOptions?.length && item.evidence?.some(source => !sameSource(source, anchor) && syllabusPassageKind(source) === 'summary') &&
        titleVariant(item.title, label))
      : [];
    const detail = exact[0];
    const target = alias.length === 1 && (!detail || !detail.parentTitle && !detail.optional && detail.weightPercent === weight &&
      detail.evidence?.some(source => sameSource(source, anchor))) ? alias[0] : detail;
    if (!target || target.deadlineStatus === 'conflicting' ||
        pair && (target.weightPercent !== weight || !!target.weightOptions?.length)) continue;
    const pageEvidence = [anchor, ...(standalone || pair || examNotice ? [rowEvidence(next)] : [])];
    const relative = relativeAssessmentTiming(timing, parseDates);
    if (relative) {
      // A week anchor is contextual even when a legacy layout reader parsed it.
      const sameAnchor = relative.weekOf === target.dueDate && target.evidence?.some(source => pageEvidence.some(page => sameSource(page, source))) &&
        !target.evidence.some(source => !pageEvidence.some(page => sameSource(page, source)) && parseDates(source.text).dates.includes(target.dueDate!));
      if (!target.dueDate || sameAnchor) {
        target.dueDate = null;
        target.start = undefined;
        target.end = undefined;
        if (!target.dateOptions?.length || target.dateOptions.every(date => date === relative.weekOf)) {
          target.dateOptions = undefined;
          const existingRule = target.relativeDeadline;
          const compatibleRule = existingRule &&
            existingRule.meeting === relative.meeting &&
            existingRule.weekNumber === relative.weekNumber &&
            (!existingRule.weekOf || !relative.weekOf || existingRule.weekOf === relative.weekOf);
          if (!existingRule || compatibleRule) {
            target.relativeDeadline = {
              ...relative,
              weekOf: existingRule?.weekOf ?? relative.weekOf,
              weekText: existingRule?.weekOf || relative.weekOf ? undefined : existingRule?.weekText ?? relative.weekText,
            };
          } else {
            target.relativeDeadline = undefined;
            target.deadlineStatus = 'conflicting';
            target.quality = {status:'conflicting', reasons:['Source passages give different deadline rules.']};
          }
        }
        if (detail && detail !== target) {
          const detailOnlyAnchor = relative.weekOf === detail.dueDate;
          if (detailOnlyAnchor) {
            detail.dueDate = null;
            detail.start = undefined;
            detail.end = undefined;
            detail.dateOptions = undefined;
          }
          merge(target, detail);
          assessments.splice(assessments.indexOf(detail), 1);
        }
        merge(target, {title:target.title, weightPercent:null, dueDate:null, evidence:pageEvidence});
      }
      continue;
    }
    const deferred = unannounced.test(timing);
    if (!deferred && !dateAtStart.test(timing.replace(submissionPrefix, ''))) continue;
    const candidate = assessmentFromEvidence(target.title, null, timing, parseDates, pageEvidence);
    if (!candidate.dueDate && !candidate.dateOptions?.length && !deferred) continue;
    if (pair) candidate.releaseDate = pair.releaseDate;
    if (candidate.dueDate && tentativeDate.test(row.heading ?? '')) candidate.deadlineStatus = 'tentative';
    if (detail && detail !== target) {
      merge(target, detail);
      assessments.splice(assessments.indexOf(detail), 1);
    }
    merge(target, candidate);
  }
  // Link explicit evaluation-section prose statements about a unique undated assessment:
  // e.g. "The tentative date of the midterm is November 10th" or "Information about the project will be posted on Avenue."
  const proseDateStmt = /\b(?:the\s+)?(?:tentative\s+|provisional\s+)?date\s+(?:of|for)\s+(?:the\s+)?(mid[- ]?term(?:\s+(?:exam(?:ination)?|test))?|final\s+exam(?:ination)?|project|essay|paper|report|presentation)\s+(?:is|will be)\s+([^.!?;]+)/i;
  const proseDeferredStmt = /\b(?:there will be (?:one|a|an)\s+|information about (?:the\s+)?|details (?:about|for|on) (?:the\s+)?)(?:[\w.-]+\s+){0,3}?(final\s+exam(?:ination)?|mid[- ]?term(?:\s+(?:exam(?:ination)?|test))?|projects?)\b/i;
  const deferredCue = /\b(?:will be (?:posted|announced)\s+(?:on|in|to|later)|at the end of the term|during the (?:final )?exam(?:ination)? period|to be (?:announced|determined|scheduled|posted))\b/i;
  const matchUniqueFamily = (family: string) => {
    const f = family.toLowerCase().replace(/s$/, '');
    const candidates = assessments.filter(a => !a.aggregate && !a.optional && (
      f.startsWith('mid') ? /\bmid[- ]?term\b/i.test(a.title) :
      f.startsWith('final') ? /\bfinal\s+exam/i.test(a.title) :
      new RegExp(`\\b${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(a.title)
    ));
    return candidates.length === 1 ? candidates[0] : undefined;
  };
  for (const row of rows) {
    if (row.furniture || unsafe.test(row.heading ?? '') || gradingPolicy.test(row.text) || !assessmentSection.test(row.heading ?? '')) continue;
    const datedStmt = proseDateStmt.exec(row.text);
    if (datedStmt && !unsafe.test(datedStmt[2])) {
      const target = matchUniqueFamily(datedStmt[1]);
      if (target && !target.dueDate && target.deadlineStatus !== 'conflicting') {
        const candidate = assessmentFromEvidence(target.title, null, datedStmt[2], parseDates, [rowEvidence(row)]);
        if (candidate.dueDate) {
          if (tentativeDate.test(datedStmt[0])) candidate.deadlineStatus = 'tentative';
          merge(target, candidate);
        }
      }
      continue;
    }
    if (!datePattern.test(row.text) && deferredCue.test(row.text)) {
      const deferredMatch = proseDeferredStmt.exec(row.text);
      if (deferredMatch) {
        const target = matchUniqueFamily(deferredMatch[1]);
        if (target && !target.dueDate && !target.dateOptions?.length && target.deadlineStatus === 'unknown') {
          target.deadlineStatus = 'unannounced';
          merge(target, {title: target.title, weightPercent: null, dueDate: null, deadlineStatus: 'unannounced', evidence: [rowEvidence(row)]});
        }
      }
    }
  }
  for (const assessment of assessments) {
    const rule = assessment.relativeDeadline;
    if (!rule?.weekNumber || rule.weekOf) continue;
    const candidates = weeks.get(rule.weekNumber);
    if (candidates?.size !== 1) continue;
    const [weekOf, source] = [...candidates][0];
    rule.weekOf = weekOf;
    merge(assessment, {title:assessment.title, dueDate:null, weightPercent:null, evidence:[rowEvidence(source)]});
  }
}
