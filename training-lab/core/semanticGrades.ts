import { z } from 'zod';
import type { Observation, SemanticFact } from './semanticSchema';
import { LabError } from './storage';

type Rule = Extract<SemanticFact, {kind: 'grading'}>['rule'];
type Node = { id: string; observation: Observation };
export const gradeScenarioSchema = z.object({
  policy: z.string().min(1).max(100),
  selected: z.string().min(1).max(100).optional(),
  scores: z.record(z.string().min(1).max(100), z.number().min(0).max(100)),
}).strict();

export type GradeScenario = z.infer<typeof gradeScenarioSchema>;
type GradeResult = { executable: true; percent: number; activeScheme?: string; schemes?: Record<string,number> }
  | { executable: false; reason: string };

/** Evaluate a complete hypothetical scenario. Scores are percentages, keyed by stable assessment IDs. */
export function evaluateSemanticGrade(nodes: Node[], raw: unknown): GradeResult {
  const scenario = gradeScenarioSchema.parse(raw);
  const facts = new Map(nodes.filter(node => ['explicit','derived'].includes(node.observation.state)).map(n => [n.id, n.observation.fact]));
  const unresolved = nodes.filter(node => node.observation.fact.kind === 'grading' && !facts.has(node.id));
  const fail = (reason: string): never => { throw new LabError('GRADE_UNSUPPORTED', reason); };
  const visited = new Set<string>();
  const leaves = new Set<string>();
  const attached = new Set<string>();
  function grade(id: string): number {
    const fact = facts.get(id);
    if (visited.has(id)) return fail(`Grading relationships contain a cycle at ${id}.`);
    if (fact?.kind === 'assessment') {
      if (leaves.has(id)) return fail(`Assessment ${id} contributes more than once within one scheme.`);
      leaves.add(id);
      attached.add(id);
      return Object.hasOwn(scenario.scores, id) ? scenario.scores[id] : fail(`Provide a score for ${id}.`);
    }
    if (fact?.kind !== 'grading') return fail(`No resolved assessment or rule for ${id}.`);
    visited.add(id);
    attached.add(id);
    const rule = fact.rule;
    let result: number;
    switch (rule.kind) {
      case 'weighted': case 'points': {
        const entries = rule.members.map(ref => {
          const link = facts.get(ref);
          if (link?.kind !== 'relation' || link.type !== 'weight-of' || link.to !== id) return fail(`Resolve contribution ${ref} for ${id}.`);
          attached.add(ref);
          const weight = rule.kind === 'weighted' ? link.weightPercent : link.points;
          if (weight === undefined) return fail(`Contribution ${ref} is missing its stated weight or point maximum.`);
          return { score: grade(link.from), weight };
        });
        const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
        if (total <= 0 || rule.kind === 'weighted' && Math.abs(total - 100) > 0.001) return fail(`Contributions for ${id} do not form a complete ${rule.kind} scheme.`);
        result = entries.reduce((sum, entry) => sum + entry.score * entry.weight, 0) / total;
        break;
      }
      case 'best-of': case 'drop-lowest': {
        const members = rule.members;
        if (!members || rule.expectedMembers !== undefined && rule.expectedMembers !== members.length) {
          return fail(`Identify every eligible assessment for ${id}.`);
        }
        const keep = rule.kind === 'best-of' ? rule.keep : members.length - rule.drop;
        if (keep < 1 || keep > members.length) return fail(`Invalid selection count for ${id}.`);
        result = members.map(ref => grade(ref)).sort((a,b) => b-a).slice(0,keep).reduce((sum, value) => sum + value,0) / keep;
        break;
      }
      case 'alternative':
        return fail('Nested alternative schemes cannot be calculated.');
      default:
        return fail(`The ${rule.kind} clause requires manual interpretation.`);
    }
    visited.delete(id);
    return result;
  }
  const root = facts.get(scenario.policy);
  if (root?.kind !== 'grading') return { executable: false, reason: 'Choose a resolved grading policy.' };
  const rootRule = root.rule;
  let result: GradeResult;
  try {
    if (rootRule.kind === 'alternative') {
      if (rootRule.selection === 'unspecified') return fail('The source does not specify how alternative schemes are selected.');
      attached.add(scenario.policy);
      const schemes: Record<string,number> = Object.create(null);
      const selected = scenario.selected;
      if (rootRule.selection === 'student-choice' && (!selected || !rootRule.members.includes(selected))) return fail('Choose one of the stated schemes.');
      for (const member of rootRule.selection === 'student-choice' ? [selected!] : rootRule.members) {
        visited.clear();
        leaves.clear();
        visited.add(scenario.policy);
        if (facts.get(member)?.kind !== 'grading') return fail(`Scheme ${member} needs its own grading rule.`);
        schemes[member] = grade(member);
      }
      const activeScheme = selected && rootRule.selection === 'student-choice' ? selected
        : rootRule.members.reduce((best, id) => schemes[id] > schemes[best] ? id : best);
      result = { executable: true, percent: schemes[activeScheme], activeScheme, schemes };
    } else {
      result = { executable: true, percent: grade(scenario.policy) };
    }
    const activeClause = (rule: Extract<Rule,{clause:string}>) =>
      !rule.target && !rule.members?.length || Boolean(rule.target && attached.has(rule.target)) ||
      (rule.members ?? []).some(id => attached.has(id));
    const blocking = nodes.find(node => node.observation.fact.kind === 'grading' &&
      'clause' in node.observation.fact.rule && activeClause(node.observation.fact.rule));
    if (blocking || unresolved.length) return fail(`Resolve or handle grading clause ${(blocking ?? unresolved[0]).id} manually.`);
    return result;
  } catch (error) {
    if (error instanceof LabError && error.code === 'GRADE_UNSUPPORTED') return { executable: false, reason: error.message };
    throw error;
  }
}
