import type { SyllabusDraft } from '../../../shared/types';
import type { LayoutFile } from '../interpreters';
import type { SemanticItem } from '../semanticReview';
import { reviewContext } from '../semanticCandidates';
import { assessmentTypes, auditDecisions, entityTypes, gradingTypes, relationTypes, teachingTypes, type SemanticFact, type SemanticTask } from '../semanticSchema';
import { bigrams, words, type Featurized } from './common';

export interface DraftOverlapInfo {
  check: string;
  draftAssessments: number;
  draftHasPolicy: boolean;
  policyCoversRule: boolean;
  bestTitleJaccard: number;
  /** Token recall of the best matching draft assessment/group title inside the audit anchor (robust for long prose rows). */
  bestTitleContainment?: number;
  passFailInDraft?: boolean;
  bonusInDraft?: boolean;
  familyInDraft: boolean;
  familyKnown: boolean;
  pctInDraft: boolean;
  hasPct: boolean;
  dateInDraft: boolean;
  hasDate: boolean;
  sameKindActivityScheduled: boolean;
  expected?: number;
  observed?: number;
}

export interface PairContextInfo {
  prev0: string;
  prev1: string;
  heading0: string;
  heading1: string;
}

export interface SemanticInput {
  context: string[];
  anchors: string[];
  headings: string[];
  columnRoles: string[];
  pageSpan: number;
  rowSpan: number;
  cellCount: number;
  /** Optional focused candidate metadata (present in v2+ datasets; featurizer degrades gracefully on v1). */
  candidateTitle?: string;
  candidateSubType?: string;
  /** Leak-free baseline draft overlap features for audit/completeness items (v3). */
  draftOverlap?: DraftOverlapInfo;
  /** Pairwise surrounding row/heading context for relation/reconciliation items (v3). */
  pairMeta?: PairContextInfo;
  /** Nearest explicit meeting label in the source layout, independent of the draft type. */
  teachingScope?: TeachingScope;
}

export const semanticClasses: Record<SemanticTask, readonly string[]> = {
  'entity-kind': entityTypes,
  'assessment-type': [...assessmentTypes, 'reject'],
  'teaching-type': [...teachingTypes, 'reject'],
  'grading-kind': [...gradingTypes, 'reject'],
  'relationship-kind': relationTypes,
  reconciliation: ['same-record', 'separate'],
  completeness: auditDecisions,
};

export const semanticNumeric = ['pageSpan', 'rowSpan', 'cellCount', 'anchors', 'contextRows', 'anchorLen', 'anchorJaccard', 'hasPercent'];

export const semanticFieldWeights: Record<string, number> = {
  T: 1.5, T2: 1.35,
  A1: 1.35, A1B: 1.15, A2: 0.9,
  CUE: 1.45, SUB: 1.2,
  OVR: 1.65, PAIR: 1.65,
  H: 0.85, COL: 0.75,
  C: 0.45,
};

export const teachingFieldWeights = { ...semanticFieldWeights, SLOT: 1.85 };

type TeachingScope = 'office-hours' | 'class-meeting';

const officeHoursLabel = /^(?:(?:\d+(?:\.\d+)*[.)]?|[•*-])\s+)?(?:(?:instructor|ta)(?:['’]s)?\s+)?(?:office|student)\s+hours?\s*(?:\([^)]*\)\s*)?:?\s*$/i;
const otherMeetingLabel = /^(?:[•*-]\s*)?(?:(?:classes|class|lectures?|tutorials?|labs?|laboratory|seminars?)\s*(?:$|:|(?:time|schedule|sections?|and\s+(?:lab|tutorial|location))\b)|(?:times?\s+(?:and\s+location\s+)?of\s+(?:classes|lectures?|labs?|tutorials?)|meeting\s+time)\b)/i;
const weekday = /\b(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)s?\b/i;
const clockRange = /\b(?:[01]?\d|2[0-3])(?::[0-5]\d)?\s*(?:[ap]\.?m\.?)?\s*(?:[-–—]|\bto\b)\s*(?:[01]?\d|2[0-3])(?::[0-5]\d)?\s*(?:[ap]\.?m\.?)?(?!\d)/i;

function meetingScope(text: string): TeachingScope | undefined {
  const cells = text.split('\t').map(cell => cell.trim());
  if (cells.some(cell => otherMeetingLabel.test(cell))) return 'class-meeting';
  if (cells.some(cell => officeHoursLabel.test(cell))) return 'office-hours';
  const label = text.match(/^(.+?):\s*(?=[a-z])/i)?.[1];
  if (label && officeHoursLabel.test(label.trim())) return 'office-hours';
}

function scopedTeachingSlot(input: SemanticInput): TeachingScope | undefined {
  const anchors = input.anchors.map(text => text.trim());
  for (const anchor of anchors) {
    const range = anchor.match(clockRange)?.[0];
    if (!weekday.test(anchor) || !range || !/:|[ap]\.?m/i.test(range)) continue;
    const scope = meetingScope(anchor) ?? input.teachingScope;
    if (scope) return scope;

    // Older snapshots preserve context strings without source row distances.
    const anchorIndex = input.context.findIndex(text => text.trim() === anchor);
    const preceding = anchorIndex < 0 ? [] : input.context.slice(0, anchorIndex).reverse();
    return [...preceding, ...anchors, ...input.headings].map(meetingScope).find(Boolean);
  }
}

export function featurizeTeaching(input: SemanticInput): Featurized {
  const features = featurizeSemantic(input);
  const scope = scopedTeachingSlot(input);
  if (scope) features.tokens.push(`SLOT:${scope}`);
  return features;
}

const assessmentCueMap: [string, RegExp][] = [
  ['lab_report', /\b(?:lab(?:oratory)? reports?|lab write[- ]?ups?|pre[- ]?labs?)\b/i],
  ['tutorial_ex', /\btutorial (?:exercise|assignment|problem|worksheet)s?\b/i],
  ['midterm', /\bmid[- ]?terms?\b/i],
  ['final_exam', /\b(?:final exam(?:ination)?|final\b.{0,12}\d+%|\bfinal\s*\.\.)/i],
  ['exam', /\b(?:exams?|examinations?)\b/i],
  ['quiz', /\bquiz(?:zes)?\b/i],
  ['test', /\btests?\b/i],
  ['essay', /\b(?:essays?|research papers?|term papers?|reflection papers?|critical review)\b/i],
  ['journal', /\b(?:journals?|reflection(?:s)?|reflective entr(?:y|ies)|reading log)\b/i],
  ['presentation', /\bpresentations?\b/i],
  ['project', /\b(?:projects?|capstone|progress report)\b/i],
  ['participation', /\b(?:participation|engagement)\b/i],
  ['attendance', /\battendance\b/i],
  ['discussion', /\bdiscussion (?:post|board|forum)s?\b/i],
  ['practical', /\bpractical(?:s| assessments?)?\b/i],
  ['assignment', /\b(?:assignments?|problem sets?|homework|proposal|case study|worksheet|exercise)\b/i],
];

const teachingCueMap: [string, RegExp][] = [
  ['office_hours', /\boffice[\s.-]?hours?\b/i],
  ['help_session', /\b(?:help|review|support|drop[- ]?in) sessions?\b/i],
  ['tutorial', /\btutorials?\b/i],
  ['lab', /\blab(?:s|orator(?:y|ies))?\b/i],
  ['seminar', /\bseminars?\b/i],
  ['workshop', /\bworkshops?\b/i],
  ['lecture', /\blec(?:ture)?s?\b/i],
];

const gradingCueMap: [string, RegExp][] = [
  ['weighted', /\btotal\b.{0,20}100\s*%|weighted contributions/i],
  ['points', /\b(?:total points?|graded out of|out of \d+\s*points?|points?\s+system)\b/i],
  ['best_of', /\b(?:best|top)\s+\d+\s+(?:of|out of)\s+\d+\b/i],
  ['drop_lowest', /\b(?:drop(?:ped|ping)?\s+(?:the\s+)?lowest|lowest\b.{0,25}\bdropped)\b/i],
  ['alternative', /\b(?:scheme\s+[a-z0-9]|option\s+[a-z0-9]|higher of|whichever is higher)\b/i],
  ['redistribution', /\b(?:redistribut\w+|reweight\w+|weight (?:is |will be )?transfer\w*|shifted to|added to the final)\b/i],
  ['missed', /\b(?:missed|absence from|unable to write|make[- ]?up|deferred)\b/i],
  ['bonus', /\b(?:bonus marks?|bonus points?|extra credit|bonus)\b/i],
  ['threshold', /\b(?:must (?:pass|achieve|earn|score|obtain)|minimum (?:grade|mark|of)|at least \d+%|passing grade)\b/i],
  ['pass_fail', /\bpass\s*[/-]\s*fail\b/i],
  ['eligibility', /\b(?:eligible|eligibility|qualify)\b/i],
  ['substitution', /\b(?:substitut\w+|replace\w+)\b.{0,50}\b(?:grade|mark|weight|exam)\b/i],
];

function extractTitleSpan(anchor: string): string {
  const trimmed = anchor.trim().replace(/^[•\-–—*]\s*/, '');
  const split = trimmed.split(/\t|\s{2,}|\s[:–—]\s|\b(?:due|worth)\b/i)[0]?.trim() ?? trimmed;
  return split.slice(0, 120);
}

function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const sa = new Set(a), sb = new Set(b);
  let inter = 0;
  for (const x of sa) if (sb.has(x)) inter++;
  return inter / (sa.size + sb.size - inter);
}

export function featurizeSemantic(input: SemanticInput): Featurized {
  const a0 = input.anchors[0] ?? '';
  const a1 = input.anchors[1] ?? '';
  const titleSpan = input.candidateTitle ?? extractTitleSpan(a0);
  const titleWords = words(titleSpan);
  const a0Words = words(a0);
  const a1Words = words(a1);
  const anchorJaccard = input.anchors.length >= 2 ? jaccard(a0Words, a1Words) : 0;
  const hasPercent = /\d+(?:\.\d+)?\s*%/.test(a0) ? 1 : 0;

  const cues: string[] = [];
  if (input.candidateSubType) cues.push(`SUB:${input.candidateSubType}`);

  // Assessment cues checked on title span first (high precision) and full anchor
  for (const [name, rx] of assessmentCueMap) {
    if (rx.test(titleSpan)) cues.push(`CUE:t_${name}`);
    else if (rx.test(a0)) cues.push(`CUE:a_${name}`);
  }
  // Sharper assessment boundary cues (essay vs milestone proposal/outline vs oral presentation vs numbered lab vs prose fragment)
  if (/\b(?:proposal|outline|draft|plan|abstract|bibliography|topic|check[- ]?in)\b/i.test(titleSpan)) {
    cues.push('CUE:t_milestone_or_prep');
  }
  if (/\b(?:paper|essay|op[- ]?ed|critique|commentary|book review)\b/i.test(titleSpan)
    && !/\b(?:proposal|outline|draft|presentation|pitch|discussion)\b/i.test(titleSpan)) {
    cues.push('CUE:t_standalone_paper');
  }
  if (/\b(?:\d+(?:\s*[-–]\s*\d+)?[- ]minute\s+presentation|make a (?:brief )?presentation|oral presentation|present(?:ing)? (?:your|their|to the class)|pitch\b|deliver a presentation|facilitating discussion|leading\b.{0,20}\bdiscussion)\b/i.test(a0)) {
    cues.push('CUE:a_oral_presentation');
  }
  if (/^\s*lab(?:oratory)?\s*#?\s*\d+\b/i.test(titleSpan)) cues.push('CUE:t_lab_numbered');
  if (/\b(?:are|is|of|for|by|on|in|to|and|or|the|with|from|that)\s*$/i.test(titleSpan.trim())
    || /^\s*(?:and|or|of|for|by|to|from|at|in|during|with)\b/i.test(titleSpan.trim())
    || /\b(?:chapter coverage|due date|final class)\b/i.test(titleSpan)) {
    cues.push('CUE:reject_fragment');
  }

  // Teaching cues separated across titleSpan, headings, and anchor (critical when anchor is just a time like "Tuesdays: 3:00 - 4:50 pm")
  const headingJoined = input.headings.join(' ');
  for (const [name, rx] of teachingCueMap) {
    if (rx.test(titleSpan)) cues.push(`CUE:t_teach_${name}`);
    if (rx.test(headingJoined)) cues.push(`CUE:h_teach_${name}`);
    if (rx.test(a0)) cues.push(`CUE:teach_${name}`);
  }
  if (/office[\s.-]?hours?/i.test(`${titleSpan} ${headingJoined}`)
    && !/\b(?:lecture|tutorial|lab(?:oratory)?|seminar|email|textbook|emergency)\b/i.test(a0)) {
    cues.push('CUE:teach_oh_heading_slot');
  }
  if (/\b(?:answer email|practical laboratory and performance tests|during the lecture time|no regularly scheduled|lab tour|instructions will be posted|writing exercise in tutorial|lab\/homework assignments|final exam\.\s*one in-class|section r:|email response)\b/i.test(`${a0} ${input.context.join(' ')}`)) {
    cues.push('CUE:teach_not_activity');
  }

  // Grading cues
  for (const [name, rx] of gradingCueMap) {
    if (rx.test(a0)) cues.push(`CUE:grade_${name}`);
  }

  // Structural / reject / policy sentence cues (critical for separating real items from prose rules!)
  if (/^[a-z]/.test(a0.trim())) cues.push('CUE:starts_lowercase');
  if (a0.length > 90) cues.push('CUE:long_sentence');
  if (a0.length <= 45) cues.push('CUE:short_span');
  if (/\b(?:do not make plans|travel during|exam(?:ination)? period|scheduled during official|registrar|equivalent to|miss multiple|breakdown of this|awarded based on|must (?:pass|achieve|obtain|complete)|weighted average of at least|obtained at least|no later than|weight \[)\b/i.test(a0)) {
    cues.push('CUE:policy_prose');
  }
  if (/\b(?:total|subtotal)\b/i.test(titleSpan)) cues.push('CUE:total_row');
  if (/\b(?:late|penalty|deduct|extension|msaf|accommodation|plagiarism|integrity)\b/i.test(a0)) cues.push('CUE:late_or_policy');
  if (/\b(?:reproduced or redistributed|prior written consent|personal (?:class )?use|copyright|feedback must equal a minimum|academic integrity violation|full grade reduction)\b/i.test(a0)) cues.push('CUE:copyright_or_admin_policy');
  if (/\b(?:computer lab|room|hall|building|avenue to learn|brightspace|owl|canvas|posted on)\b/i.test(a0)) cues.push('CUE:facility_or_lms');
  if (/\b(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?)\b/i.test(a0) && /\b\d{1,2}:\d{2}\b|\b\d{1,2}\s*[ap]\.?m\.?\b/i.test(a0)) {
    cues.push('CUE:has_meeting_time');
  }
  if (/\b(?:every week|weekly|bi-?weekly|best \d+ of \d+|each week|after every|ongoing)\b/i.test(a0)) cues.push('CUE:recurring_or_flexible');
  if (/\b(?:reading week|recess|no (?:class|lecture|lab|tutorial)|cancel(?:led|ed)|holiday)\b/i.test(a0)) cues.push('CUE:exception_cue');
  if (hasPercent) cues.push('CUE:has_percent');
  if (/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b/i.test(a0)) cues.push('CUE:has_date');
  if (/[\w.+-]+@[\w.-]+\.[a-z]{2,}/.test(a0)) cues.push('CUE:has_email');
  if (/\b(?:helpdesk|support|accessibility|registrar|ombud|wellness|counselling|student\s*services|it\s*service)\b/i.test(a0)) cues.push('CUE:service_contact');

  // Pairwise reconciliation cues when 2+ anchors are present
  if (input.anchors.length >= 2) {
    const nums0 = (a0.match(/\b\d+\b/g) ?? []).join(',');
    const nums1 = (a1.match(/\b\d+\b/g) ?? []).join(',');
    if (nums0 && nums1 && nums0 !== nums1) cues.push('CUE:pair_diff_nums');
    if (anchorJaccard >= 0.7) cues.push('CUE:pair_high_overlap');
    else if (anchorJaccard <= 0.25) cues.push('CUE:pair_low_overlap');
    const p0 = /%/.test(a0), p1 = /%/.test(a1);
    const d0 = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|week\s*\d)/i.test(a0);
    const d1 = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|week\s*\d)/i.test(a1);
    if ((p0 && d1 && !p1) || (p1 && d0 && !p0)) cues.push('CUE:pair_weight_date_complement');
    if (input.rowSpan <= 3) cues.push('CUE:pair_adjacent');
    else if (input.rowSpan > 25) cues.push('CUE:pair_distant');
  }

  // Enhanced pairwise contextual features (v3) for reconciliation & relationship-kind
  if (input.pairMeta && input.anchors.length >= 2) {
    const pm = input.pairMeta;
    const norm0 = a0.toLowerCase().replace(/\s+/g, ' ').trim();
    const norm1 = a1.toLowerCase().replace(/\s+/g, ' ').trim();
    if (norm0 === norm1) cues.push('PAIR:exact_anchor_match');
    const c0 = `${pm.prev0} ${a0}`, c1 = `${pm.prev1} ${a1}`;
    const cJac = jaccard(words(c0), words(c1));
    if (cJac >= 0.65) cues.push('PAIR:ctx_high');
    else if (cJac <= 0.25) cues.push('PAIR:ctx_low');

    // Compare assessment families on anchor and anchor+prev
    const fam = (s: string) => assessmentCueMap.find(([, rx]) => rx.test(s))?.[0] ?? null;
    const f0 = fam(a0) ?? fam(pm.prev0), f1 = fam(a1) ?? fam(pm.prev1);
    if (f0 && f1) {
      cues.push(f0 === f1 ? 'PAIR:same_assess_family' : 'PAIR:diff_assess_family');
      if (f0 === f1) cues.push(`PAIR:fam_${f0}`);
    }

    // Compare percentages
    const pct0 = [...a0.matchAll(/\b(\d+(?:\.\d+)?)\s*%/g)].map(m => m[1]);
    const pct1 = [...a1.matchAll(/\b(\d+(?:\.\d+)?)\s*%/g)].map(m => m[1]);
    if (pct0.length && pct1.length) {
      const samePct = pct0.some(p => pct1.includes(p));
      cues.push(samePct ? 'PAIR:same_pct' : 'PAIR:diff_pct');
    } else if (pct0.length !== pct1.length) {
      cues.push('PAIR:one_has_pct');
    }

    // Compare explicit dates (month + day)
    const dateRx = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+0?(\d{1,2})\b/gi;
    const datesOf = (s: string) => [...s.matchAll(dateRx)].map(m => `${m[1].toLowerCase()}-${m[2]}`);
    const d0 = datesOf(c0), d1 = datesOf(c1);
    if (d0.length && d1.length) {
      const sameD = d0.some(d => d1.includes(d));
      cues.push(sameD ? 'PAIR:same_date' : 'PAIR:diff_date');
    }

    // Compare ordinals / numbers / Roman numerals / letters / terms across both anchors & preceding rows
    const ordOf = (s: string) => [
      ...[...s.matchAll(/\b(?:assignment|quiz|lab|test|midterm|essay|paper|report|module|part|batch|phase|week|tutorial|reflection|case|exam)\s*#?\s*(\d+|[ivx]{1,4}|[a-d])\b/gi)].map(m => `${m[0].split(/\s|#/)[0].toLowerCase()}:${m[1].toLowerCase()}`),
      ...[...s.matchAll(/\b(fall|winter|spring|summer)\b/gi)].map(m => `term:${m[1].toLowerCase()}`),
      ...[...s.matchAll(/\b(evaluation|feedback|outline|draft|proposal|presentation|complete|introduction)\b/gi)].map(m => `stage:${m[1].toLowerCase()}`),
    ];
    const o0 = new Set(ordOf(c0)), o1 = new Set(ordOf(c1));
    if (o0.size && o1.size) {
      const inter = [...o0].filter(x => o1.has(x)).length;
      if (inter === 0) cues.push('PAIR:diff_ordinal_or_stage');
      else if (inter === o0.size && inter === o1.size) cues.push('PAIR:same_ordinal_or_stage');
      else cues.push('PAIR:partial_ordinal_overlap');
    }

    // Detect repeated table headers or policy boilerplate (always separate/unrelated!)
    if (/^(?:week|date|topic|component|assessment|due|weight)\b/i.test(norm0) && /\b(?:date|topic|assignment|due|weight)\b/i.test(norm0)) {
      cues.push('PAIR:table_header_repeat');
    }
    if (/^\(?\s*(?:by\s+)?\d{1,2}:\d{2}\s*(?:[ap]\.?m\.?)?\s*\)?$/i.test(norm0) || /^\d{1,2}:\d{2}\s*[ap]m\b/i.test(norm0)) {
      cues.push('PAIR:time_only_anchor');
    }
    if (/\b(?:plagiarism|for example|late penalty|grace period|without academic penalty|detection software)\b/i.test(c0)) {
      cues.push('PAIR:policy_prose_repeat');
    }
    const isEvalH = (h: string) => /eval|grad|assess|mark|breakdown/i.test(h);
    const isDetailH = (h: string) => /deliver|sched|detail|descript|policy|msaf|and\b/i.test(h);
    if ((isEvalH(pm.heading0) && isDetailH(pm.heading1)) || (isEvalH(pm.heading1) && isDetailH(pm.heading0))) {
      cues.push('PAIR:eval_to_detail_headings');
    }
    if (pm.heading0 && pm.heading1 && pm.heading0 !== pm.heading1) cues.push('PAIR:diff_heading');
  }

  // Leak-free baseline draft-overlap features (v3) for completeness
  if (input.draftOverlap) {
    const o = input.draftOverlap;
    const chk = o.check;
    cues.push(`OVR:chk_${chk}`);
    if (o.draftAssessments === 0) cues.push('OVR:draft_a_0', `OVR:${chk}_draft_a_0`);
    else if (o.draftAssessments <= 3) cues.push('OVR:draft_a_few');
    else cues.push('OVR:draft_a_many');

    cues.push(o.draftHasPolicy ? 'OVR:has_gp' : 'OVR:no_gp');
    cues.push(`${chk === 'grading-rule' ? (o.draftHasPolicy ? 'OVR:gr_has_gp' : 'OVR:gr_no_gp') : 'OVR:non_gr'}`);
    if (o.policyCoversRule) cues.push('OVR:gp_covers_rule', `OVR:${chk}_gp_covers`);
    else if (chk === 'grading-rule') cues.push('OVR:gr_uncovered');

    if (o.bestTitleJaccard >= 0.45) cues.push('OVR:title_hit_high', `OVR:${chk}_title_high`);
    else if (o.bestTitleJaccard >= 0.2) cues.push('OVR:title_hit_mid');
    else cues.push('OVR:title_hit_none');

    const contain = o.bestTitleContainment ?? 0;
    if (contain >= 0.67) cues.push('OVR:title_contained_high', `OVR:${chk}_title_contained`);
    else if (contain >= 0.4) cues.push('OVR:title_contained_mid');
    else cues.push('OVR:title_contained_none');

    if (o.passFailInDraft && /\bpass\s*[/-]\s*fail\b/i.test(`${a0} ${input.context.join(' ')}`)) {
      cues.push('OVR:pass_fail_resolved');
    }
    if (o.bonusInDraft && /\b(?:bonus|extra credit)\b/i.test(`${a0} ${input.context.join(' ')}`)) {
      cues.push('OVR:bonus_resolved');
    }
    if (chk === 'unresolved-reference' && /\b(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?)\b/i.test(a0) && /\b\d{1,2}:\d{2}\b|\b\d{1,2}\s*[ap]\.?m\.?\b/i.test(a0)) {
      cues.push('OVR:teaching_time_in_anchor');
    }

    if (o.familyKnown) {
      cues.push(o.familyInDraft ? 'OVR:family_in_draft' : 'OVR:family_missing');
      cues.push(o.familyInDraft ? `OVR:${chk}_fam_in` : `OVR:${chk}_fam_miss`);
    }
    if (o.hasPct) cues.push(o.pctInDraft ? 'OVR:pct_in_draft' : 'OVR:pct_not_in_draft');
    if (o.hasDate) cues.push(o.dateInDraft ? 'OVR:date_in_draft' : 'OVR:date_not_in_draft');
    if (o.sameKindActivityScheduled) cues.push('OVR:act_sched_exists', `OVR:${chk}_act_sched`);
    else if (chk === 'unresolved-reference') cues.push('OVR:act_no_sched');

    if (o.expected !== undefined) {
      const obs = o.observed ?? 0;
      if (obs === 0) cues.push('OVR:cnt_obs_0');
      else if (obs < o.expected) cues.push('OVR:cnt_obs_partial');
      if (o.draftAssessments >= o.expected) cues.push('OVR:cnt_draft_gte_exp');
      else cues.push('OVR:cnt_draft_lt_exp');
    }

    // Domain-general audit semantics: flexible windows vs administrative false alarms vs late penalties vs heading fragments
    const fullAuditText = `${a0} ${input.context.join(' ')}`;
    if (/\b(?:grace period|built[- ]in|flexible deadline|flexibility|best\s+\d+\s+(?:out\s+)?of\s+\d+|drop(?:ped|ping)?\s+(?:the\s+)?lowest|choose which|any \d+ weeks|one week after|due date ranges?|longer window|check (?:the )?(?:owl|brightspace|mosaic|avenue))\b/i.test(fullAuditText)) {
      cues.push('OVR:flex_cue');
    }
    if (/\b(?:late (?:lab |report|assignment|submission|penalty|mark|work)|per day|deducted|will only be worth|not be accepted|no credit is given|zero grade|receive a (?:grade of )?(?:0|zero)|will be 0|no extensions|no make[- ]?ups?)\b/i.test(a0)) {
      cues.push('OVR:late_penalty_row');
    }
    if (/\b(?:assignment no\.?|to be posted on|marking scheme|grading scheme|lecture outline|course schedule|exam period:)\b/i.test(a0) && !hasPercent) {
      cues.push('OVR:table_header_audit');
    }
    if (/\b(?:feedback must equal|plagiarism detection|withdrawal \(wdn\)|wdn|tuition refund|there are no lectures|practical laboratory and performance tests|numerical marking scheme|detailed marking scheme will be posted|registrar services|office:\s*[a-z]+|no late assignments will be accepted|anticipate missing an assignment|reserve the right to deny|multiple exam situation|academic integrity violation|minimum full grade reduction)\b/i.test(fullAuditText)) {
      cues.push('OVR:admin_or_false_alarm');
    }
    if (a0.trim().length <= 28 && !/\d/.test(a0)) cues.push('OVR:short_heading_only');
    if (/\b(?:minimum (?:grade|mark|of)|must (?:pass|achieve|obtain)|at least \d+%|pass\s*[/-]\s*fail|reweight|redistribut|reallocated|transferred to the final|drop the lowest|drop your lowest|substitut|bonus marks?|extra credit)\b/i.test(a0)) {
      cues.push('OVR:substantive_rule_text');
    }
  }

  return {
    tokens: [
      ...titleWords.map(w => `T:${w}`),
      ...bigrams(titleWords.slice(0, 10), 'T2:'),
      ...a0Words.map(w => `A1:${w}`),
      ...bigrams(a0Words.slice(0, 16), 'A1B:'),
      ...input.anchors.slice(1).flatMap(text => words(text).map(word => `A2:${word}`)),
      ...input.context.flatMap(text => words(text).slice(0, 40).map(word => `C:${word}`)),
      ...input.headings.flatMap(text => words(text).map(word => `H:${word}`)),
      ...input.columnRoles.map(role => `COL:${role}`),
      ...cues,
    ],
    numeric: [
      input.pageSpan,
      Math.log1p(input.rowSpan),
      input.cellCount,
      input.anchors.length,
      input.context.length,
      Math.log1p(a0.length),
      anchorJaccard,
      hasPercent,
    ],
  };
}

export function taskLabels(fact: SemanticFact): [SemanticTask, string][] {
  switch (fact.kind) {
    case 'mention': return [['entity-kind', fact.entity]];
    case 'assessment': return [['assessment-type', fact.type]];
    case 'teaching': return [['teaching-type', fact.type]];
    case 'grading': return [['grading-kind', fact.rule.kind]];
    case 'relation': return fact.type === 'same-record'
      ? [['relationship-kind', fact.type], ['reconciliation', 'same-record']]
      : [['relationship-kind', fact.type]];
    case 'audit': return [['completeness', fact.decision]];
    default: return [];
  }
}

const nullLabels: Record<SemanticTask, string> = {
  'entity-kind': 'other', 'assessment-type': 'reject', 'teaching-type': 'reject', 'grading-kind': 'reject',
  'relationship-kind': 'unrelated', reconciliation: 'separate', completeness: 'false-alarm',
};

const monthRx = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+0?(\d{1,2})\b/gi;
const monthNum: Record<string, string> = { jan:'01', feb:'02', mar:'03', apr:'04', may:'05', jun:'06', jul:'07', aug:'08', sep:'09', oct:'10', nov:'11', dec:'12' };

function extractMonthDays(text: string): string[] {
  return [...text.matchAll(monthRx)].map(m => `${monthNum[m[1].toLowerCase().slice(0,3)]}-${m[2].padStart(2,'0')}`);
}

function computeDraftOverlap(fact: Extract<SemanticFact, { kind: 'audit' }>, anchorTexts: string[], contextTexts: string[], draft: SyllabusDraft): DraftOverlapInfo {
  const a0 = anchorTexts[0] ?? '';
  const allText = `${a0} ${contextTexts.join(' ')}`;
  const a0Words = words(a0);
  const assessments = draft.assessments ?? [];
  const activities = draft.activities ?? [];
  const exceptions = draft.exceptions ?? [];
  const gp = draft.details?.gradingPolicy;
  const gpText = gp ? JSON.stringify(gp).toLowerCase() : '';
  const draftHasPolicy = !!(gp && ((gp.schemes?.some(s => (s.rules?.length ?? 0) > 0)) || gp.limitationNote));

  // Check whether draft gradingPolicy already mentions the same grading rule concept as a0
  let policyCoversRule = false;
  if (draftHasPolicy) {
    if (/\b(?:best|top)\s+\d+\s+(?:of|out of)\s+\d+/i.test(allText) && gpText.includes('bestof')) policyCoversRule = true;
    if (/\bdrop(?:ped|ping)?\s+(?:the\s+)?lowest|lowest\b.{0,25}\bdropped/i.test(allText) && gpText.includes('droplowest')) policyCoversRule = true;
    if (/\b(?:minimum|must pass|passing grade|at least \d+%)/i.test(allText) && /passing condition|mandatory|threshold|minimum/i.test(gpText)) policyCoversRule = true;
    // Check if the specific assessment family mentioned with drop/best is in gpText
    const fam = assessmentCueMap.find(([, rx]) => rx.test(allText))?.[0];
    if (policyCoversRule && fam && !gpText.includes(fam.replace('_', ' ')) && !gpText.includes(fam.slice(0, 4))) {
      // e.g. gp covers labs dropLowest, but audit row is about quizzes dropLowest!
      if (/\b(?:quiz|lab|assignment)\b/i.test(allText)) policyCoversRule = false;
    }
  }

  // Title Jaccard & containment recall against draft.assessments + draft.assessmentGroups
  const stopWords = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'will', 'each', 'are', 'all', 'for', 'not']);
  const contentWords = (s: string) => words(s).filter(w => w.length >= 3 && !stopWords.has(w));
  const a0Set = new Set(contentWords(a0));
  let bestTitleJaccard = 0;
  let bestTitleContainment = 0;
  const candidateTitles = assessments.map(a => a.title);
  for (const title of candidateTitles) {
    const tw = words(title);
    const j = jaccard(a0Words, tw);
    if (j > bestTitleJaccard) bestTitleJaccard = j;
    const cw = contentWords(title);
    if (cw.length >= 1) {
      let hits = 0;
      for (const w of cw) if (a0Set.has(w) || a0Set.has(w.replace(/s$/, '')) || a0Set.has(`${w}s`)) hits++;
      const c = hits / cw.length;
      if (c > bestTitleContainment) bestTitleContainment = c;
    }
  }
  const passFailInDraft = (gp?.mode === 'passFail') || (draft.details?.gradingMode === 'passFail') || gpText.includes('passfail');
  const bonusInDraft = assessments.some(a => a.optional || /\b(?:bonus|extra credit)\b/i.test(a.title));
  const famEntry = assessmentCueMap.find(([, rx]) => rx.test(a0));
  const familyKnown = !!famEntry;
  const familyInDraft = famEntry ? candidateTitles.some(t => famEntry[1].test(t)) : false;

  // Weight percentage match
  const pcts = [...a0.matchAll(/\b(\d+(?:\.\d+)?)\s*%/g)].map(m => Number(m[1]));
  const hasPct = pcts.length > 0;
  const pctInDraft = hasPct && assessments.some(a => typeof a.weightPercent === 'number' && pcts.some(p => Math.abs(p - a.weightPercent!) < 0.01));

  // Date match (month-day) against draft assessments or exceptions
  const mds = extractMonthDays(a0);
  const hasDate = mds.length > 0;
  const dateInDraft = hasDate && (
    assessments.some(a => a.dueDate && mds.some(md => a.dueDate!.endsWith(md)))
    || exceptions.some(e => e.startDate && mds.some(md => e.startDate.endsWith(md)))
  );

  // Activity schedule match (for teaching-unresolved / teaching-audit)
  const teachEntry = teachingCueMap.find(([, rx]) => rx.test(a0));
  const sameKindActivityScheduled = teachEntry
    ? activities.some(a => a.include !== false && !!a.schedule?.weekdays?.length && (teachEntry[1].test(a.kind) || teachEntry[1].test(a.title)))
    : activities.some(a => a.include !== false && !!a.schedule?.weekdays?.length);

  return {
    check: fact.check,
    draftAssessments: assessments.length,
    draftHasPolicy,
    policyCoversRule,
    bestTitleJaccard: Math.round(bestTitleJaccard * 1000) / 1000,
    bestTitleContainment: Math.round(bestTitleContainment * 1000) / 1000,
    passFailInDraft,
    bonusInDraft,
    familyInDraft,
    familyKnown,
    pctInDraft,
    hasPct,
    dateInDraft,
    hasDate,
    sameKindActivityScheduled,
    ...(fact.expected !== undefined ? { expected: fact.expected } : {}),
    ...(fact.observed !== undefined ? { observed: fact.observed } : {}),
  };
}

/** Features use baseline evidence and the uncorrected layout/draft only. */
export function semanticInput(item: SemanticItem, layout: LayoutFile, draft?: SyllabusDraft): SemanticInput | undefined {
  const evidence = item.candidate?.evidence;
  if (!evidence?.length) return undefined;
  const anchors = evidence.flatMap(ref => {
    const row = layout.rows[ref.row];
    return row ? [{ row, ref }] : [];
  }).slice(0, 8);
  const range = (values: number[]) => values.length ? Math.max(...values) - Math.min(...values) : 0;
  const fact = item.candidate!.fact;
  const candidateTitle = fact.kind === 'assessment' || fact.kind === 'teaching' ? fact.title.slice(0, 200)
    : fact.kind === 'mention' ? fact.text.slice(0, 200)
    : fact.kind === 'grading' ? fact.label.slice(0, 200)
    : undefined;
  const candidateSubType = fact.kind === 'audit' ? `audit_${fact.check}`
    : fact.kind === 'grading' ? `grading_${fact.rule.kind}`
    : fact.kind === 'relation' ? `rel_${fact.type}`
    : fact.kind === 'mention' ? `ent_${fact.entity}`
    : fact.kind === 'assessment' ? `assess_${fact.type}`
    : fact.kind === 'teaching' ? `teach_${fact.type}`
    : undefined;
  const anchorTexts = anchors.map(({ row, ref }) => (ref.cell === undefined ? row.text : row.cells[ref.cell]?.text ?? row.text).slice(0, 800));
  const contextTexts = reviewContext(layout, anchors.map(a => a.ref), 1).map(row => row.text.slice(0, 800));
  let teachingScope: TeachingScope | undefined;
  if (fact.kind === 'teaching' && anchors.length) {
    const { ref, row } = anchors[0];
    // PDF extraction can carry an Office Hours heading into the lecture table.
    // Prefer the closest explicit label on the same page to that stale heading.
    const previous = layout.rows.slice(Math.max(0, ref.row - 8), ref.row)
      .filter(candidate => candidate.page === row.page).reverse();
    teachingScope = [row.text, ...previous.map(candidate => candidate.text)].map(meetingScope).find(Boolean);
  }

  const draftOverlap = fact.kind === 'audit' && draft
    ? computeDraftOverlap(fact, anchorTexts, contextTexts, draft)
    : undefined;
  const pairMeta: PairContextInfo | undefined = fact.kind === 'relation' && anchors.length >= 2
    ? {
        prev0: (layout.rows[anchors[0].ref.row - 1]?.text ?? '').slice(0, 240),
        prev1: (layout.rows[anchors[1].ref.row - 1]?.text ?? '').slice(0, 240),
        heading0: (anchors[0].row.heading ?? '').slice(0, 120),
        heading1: (anchors[1].row.heading ?? '').slice(0, 120),
      }
    : undefined;

  return {
    context: contextTexts,
    anchors: anchorTexts,
    headings: [...new Set(anchors.flatMap(({ row }) => row.heading ? [row.heading] : []))],
    columnRoles: [...new Set(anchors.flatMap(({ row }) => row.tableColumns?.map(c => c.role) ?? []))],
    pageSpan: range(anchors.map(({ row }) => row.page)),
    rowSpan: range(anchors.map(({ ref }) => ref.row)),
    cellCount: anchors.reduce((sum, { row }) => sum + row.cells.length, 0),
    ...(candidateTitle ? { candidateTitle } : {}),
    ...(candidateSubType ? { candidateSubType } : {}),
    ...(draftOverlap ? { draftOverlap } : {}),
    ...(pairMeta ? { pairMeta } : {}),
    ...(teachingScope ? { teachingScope } : {}),
  };
}

export function reviewedTaskLabel(task: SemanticTask, item: SemanticItem) {
  const review = item.reviewed;
  if (!review) return undefined;
  if (!review.observation) return nullLabels[task];
  const { state, fact } = review.observation;
  if (state === 'ambiguous' || state === 'conflict') return undefined;
  if (task === 'reconciliation' && fact.kind === 'relation') return fact.type === 'same-record' ? 'same-record' : 'separate';
  return taskLabels(fact).find(([target]) => target === task)?.[1] ?? nullLabels[task];
}
