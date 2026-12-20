import type { Assessment, Course, GradingPolicy, GradingRule, GradingScheme } from './types';

export interface GradeEvaluationResult {
  currentGrade: number;
  executable: boolean;
  activeSchemeLabel?: string;
  schemeBreakdown?: Array<{ id: string; label: string; score: number; coveredWeight: number }>;
  limitationNote?: string;
}

type GradedItem = Pick<Assessment, 'title' | 'weightPercent' | 'gradePercent'>;

function normalizeFamily(text: string): string {
  return text
    .toLowerCase()
    .replace(/\bexaminations?\b/g, 'exam')
    .replace(/\bmid[- ]?terms?(?:\s+(?:exam|test))?\b/g, 'midterm')
    .replace(/\bquizzes\b/g, 'quiz')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesRule(title: string, rule: GradingRule): boolean {
  const normTitle = normalizeFamily(title);
  const normPattern = normalizeFamily(rule.matchPattern);
  if (!normPattern) return false;
  if (normTitle === normPattern) return true;
  if (normTitle.startsWith(normPattern + ' ') || normTitle.includes(normPattern)) return true;
  const singular = normPattern.replace(/ies$/, 'y').replace(/s$/, '');
  return singular.length >= 3 && (normTitle === singular || normTitle.startsWith(singular + ' ') || normTitle.includes(singular));
}

function evaluateRule(rule: GradingRule, items: GradedItem[]): { earned: number; coveredWeight: number } {
  const matching = items.filter(a => a.gradePercent !== null && matchesRule(a.title, rule));
  if (!matching.length) return { earned: 0, coveredWeight: 0 };

  const scores = matching.map(a => a.gradePercent!).sort((a, b) => b - a);

  if (rule.kind === 'bestOf') {
    const k = Math.max(1, rule.count ?? scores.length);
    const selected = scores.slice(0, Math.min(k, scores.length));
    const avg = selected.reduce((sum, s) => sum + s, 0) / selected.length;
    const effectiveWeight =
      rule.perItemWeight !== undefined
        ? rule.perItemWeight * selected.length
        : rule.weightPercent * (selected.length / k);
    return { earned: avg * effectiveWeight, coveredWeight: effectiveWeight };
  }

  if (rule.kind === 'dropLowest') {
    const drop = Math.max(0, rule.dropCount ?? 1);
    const totalExpected = rule.of ?? scores.length;
    // Only drop when we have more graded items than the drop count (or when all items are graded)
    const keepCount = scores.length > drop ? scores.length - drop : scores.length;
    const selected = scores.slice(0, keepCount);
    const avg = selected.reduce((sum, s) => sum + s, 0) / selected.length;
    const expectedKept = Math.max(1, totalExpected - drop);
    const effectiveWeight = rule.weightPercent * Math.min(1, selected.length / expectedKept);
    return { earned: avg * effectiveWeight, coveredWeight: effectiveWeight };
  }

  // Standard rule (single item or equal-weight group)
  if (rule.perItemWeight !== undefined && rule.count && rule.count > 1) {
    const selected = scores.slice(0, rule.count);
    const avg = selected.reduce((sum, s) => sum + s, 0) / selected.length;
    const effectiveWeight = rule.perItemWeight * selected.length;
    return { earned: avg * effectiveWeight, coveredWeight: effectiveWeight };
  }

  const avg = scores.reduce((sum, s) => sum + s, 0) / scores.length;
  return { earned: avg * rule.weightPercent, coveredWeight: rule.weightPercent };
}

function evaluateScheme(scheme: GradingScheme, items: GradedItem[]): { score: number; coveredWeight: number } {
  let earned = 0;
  let coveredWeight = 0;
  for (const rule of scheme.rules) {
    const res = evaluateRule(rule, items);
    earned += res.earned;
    coveredWeight += res.coveredWeight;
  }
  const score = coveredWeight > 0 ? earned / coveredWeight : 0;
  return { score, coveredWeight };
}

export function evaluateCourseGrade(
  course: Pick<Course, 'details'>,
  assessments: GradedItem[],
): GradeEvaluationResult {
  const policy: GradingPolicy | undefined = course.details?.gradingPolicy;
  const mode = policy?.mode ?? course.details?.gradingMode ?? 'weighted';

  if (mode === 'passFail' || mode === 'informational') {
    return {
      currentGrade: 0,
      executable: false,
      limitationNote: policy?.limitationNote ?? 'Course uses a non-weighted or informational grading policy.',
    };
  }

  if (policy && !policy.executable) {
    return {
      currentGrade: 0,
      executable: false,
      limitationNote: policy.limitationNote ?? 'This grading policy cannot be safely calculated automatically.',
    };
  }

  if (policy && policy.mode === 'schemes' && policy.schemes?.length) {
    const breakdown = policy.schemes.map(scheme => {
      const res = evaluateScheme(scheme, assessments);
      return { id: scheme.id, label: scheme.label, score: res.score, coveredWeight: res.coveredWeight };
    });
    const valid = breakdown.filter(b => b.coveredWeight > 0);
    if (!valid.length) {
      return { currentGrade: 0, executable: true, schemeBreakdown: breakdown };
    }
    const best = valid.reduce((a, b) => (b.score > a.score ? b : a), valid[0]);
    return {
      currentGrade: Math.round(best.score),
      executable: true,
      activeSchemeLabel: best.label,
      schemeBreakdown: breakdown,
    };
  }

  // Default weighted average
  const graded = assessments.filter(a => a.gradePercent !== null && a.weightPercent > 0);
  const weight = graded.reduce((sum, a) => sum + a.weightPercent, 0);
  const currentGrade = weight ? Math.round(graded.reduce((sum, a) => sum + a.gradePercent! * a.weightPercent, 0) / weight) : 0;
  return { currentGrade, executable: true };
}
