import type { GradingPolicy } from '../../shared/types';
import type { LayoutFile } from './interpreters';
import { evidenceRowIndex } from './records';
import type { EvidenceRef, Observation, SemanticFact } from './semanticSchema';
import type { SemanticCandidate } from './semanticCandidates';
import { gradingSelection } from '../../shared/gradingEngine';

type AssessmentFact = Extract<SemanticFact,{kind:'assessment'}>;
type GradingFact = Extract<SemanticFact,{kind:'grading'}>;
const familyKey = (text: string) => text.toLowerCase().replace(/\b(?:quizzes|examinations?)\b/g, token => token === 'quizzes' ? 'quiz' : 'exam')
  .replace(/\bmid[- ]?terms?(?:\s+exam)?\b/g,'midterm').replace(/[^a-z0-9 ]/g,' ').replace(/ +/g,' ').trim();

function sameFamily(title: string, pattern: string) {
  const name = familyKey(title);
  const family = familyKey(pattern).replace(/s$/,'');
  return !!family && (name === family || name.startsWith(`${family} `));
}

export function gradingCandidates(policy: GradingPolicy, layout: LayoutFile, facts: SemanticCandidate[]): SemanticCandidate[] {
  if (!policy.schemes?.length) return [];
  const assessments = facts.flatMap(item => item.observation.fact.kind === 'assessment' ? [{ id:item.id, fact:item.observation.fact }] : []);
  const refs: EvidenceRef[] = (policy.evidence ?? []).flatMap(e => {
    const row = evidenceRowIndex(e,layout.rows);
    return row === undefined ? [] : [{row}];
  }).slice(0,25);
  const out: SemanticCandidate[] = [];
  const add = (id:string,fact:SemanticFact,evidence:EvidenceRef[],state:Observation['state']='derived',note?:string) => {
    out.push({id,observation:{fact,evidence,state,note}});
  };
  const members: string[] = [];
  for (const [index,scheme] of policy.schemes.entries()) {
    const id = `scheme-${index}`;
    members.push(id);
    const contributions: string[] = [];
    let unresolved = Math.abs(scheme.totalWeightPercent - 100) > 0.001;
    for (const [n,rule] of scheme.rules.entries()) {
      const ruleRefs = refs.filter(ref => layout.rows[ref.row].text.toLowerCase().includes(rule.label.toLowerCase()) ||
        sameFamily(layout.rows[ref.row].cells[0]?.text ?? '',rule.matchPattern));
      const evidence = ruleRefs.length ? ruleRefs : refs;
      const matches = assessments.filter(a => sameFamily(a.fact.title,rule.matchPattern)).map(a => a.id);
      const contribution = (subject: string, percent: number, suffix: string) => {
        const link = `${id}-contribution-${n}${suffix}`;
        contributions.push(link);
        add(link,{kind:'relation',type:'weight-of',from:subject,to:id,weightPercent:percent},evidence);
      };
      if (rule.kind === 'redistribution') {
        unresolved = true;
        add(`${id}-rule-${n}`,{kind:'grading',label:rule.label,rule:{
          kind:'redistribution',clause:rule.label,condition:rule.condition,members:matches.length ? matches : undefined,
          amount:rule.weightPercent,target:id,
        }},evidence,'derived');
      } else if (rule.kind === 'bestOf' || rule.kind === 'dropLowest') {
        const selectionId = `${id}-rule-${n}`;
        const complete = !!rule.of && matches.length === rule.of;
        const base = { members:complete ? matches : undefined, expectedMembers:rule.of, family:rule.matchPattern };
        const expression: GradingFact['rule'] = rule.kind === 'bestOf'
          ? { ...base,kind:'best-of',keep:rule.count ?? 1 } : { ...base,kind:'drop-lowest',drop:rule.dropCount ?? 1 };
        add(selectionId,{kind:'grading',label:rule.label,rule:expression},evidence,complete ? 'derived' : 'ambiguous',
          complete ? undefined : 'Identify the full eligible set from the source before calculating.');
        contribution(selectionId,rule.weightPercent,'');
        unresolved ||= !complete;
      } else if (rule.count && rule.perItemWeight && matches.length === rule.count && Math.abs(rule.count * rule.perItemWeight - rule.weightPercent) < 0.001) {
        matches.forEach((subject,i) => contribution(subject,rule.perItemWeight!,`-${i}`));
      } else if (matches.length === 1 && (!rule.count || rule.count === 1)) {
        contribution(matches[0],rule.weightPercent,'');
      } else {
        unresolved = true;
        add(`${id}-rule-${n}`,{kind:'grading',label:rule.label,rule:{
          kind:'other',clause:rule.label,members:matches.length ? matches : undefined,amount:rule.weightPercent,target:id,
        }},evidence,'ambiguous','The named contribution still needs to be linked to its assessment or group.');
      }
    }
    if (!contributions.length) {
      add(id,{kind:'grading',label:scheme.label,rule:{kind:'other',clause:scheme.rules.map(rule=>rule.label).join('\n').slice(0,2000),target:'alternative-policy'}},
        refs,'ambiguous','Link the scheme contributions.');
    } else {
      add(id,{kind:'grading',label:scheme.label,rule:{kind:'weighted',members:contributions}},refs,
        unresolved ? 'ambiguous' : 'derived',unresolved ? 'Review unresolved scheme contributions.' : undefined);
    }
  }
  if (members.length > 1) {
    const selectionRows = layout.rows.flatMap((row,index) => gradingSelection(row.text) ? [{row:index}] : []).slice(0,5);
    const selectionText = selectionRows.map(ref => layout.rows[ref.row].text).join(' ');
    const selected = gradingSelection(selectionText);
    const selection = selected === 'studentChoice' ? 'student-choice' : selected ?? 'unspecified';
    add('alternative-policy',{kind:'grading',label:'Alternative grading schemes',rule:{kind:'alternative',members,selection}},
      [...refs,...selectionRows].slice(0,30),selection === 'unspecified' ? 'ambiguous' : 'derived');
  }
  return out;
}

export function selectionClause(text: string, assessments: AssessmentFact[]): GradingFact['rule'] | undefined {
  const numbers: Record<string,number> = { one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12 };
  const number = (token: string) => Number(token) || numbers[token.toLowerCase()];
  const best = /\b(?:best|top|highest)\s+(\w+)\s+(?:of|out of)\s+(\w+)\s+([a-z]+(?: reports?| exercises?)?)/i.exec(text);
  const drop = /\b(?:drop(?:ping|ped)?\s+(?:the\s+)?lowest|lowest)\s+(\w+)\s+(?:of|out of)\s+(\w+)\s+([a-z]+(?: reports?| exercises?)?)/i.exec(text);
  const match = best ?? drop;
  if (!match) return undefined;
  const n = number(match[1]), expectedMembers = number(match[2]);
  if (!n || !expectedMembers || n > expectedMembers || !best && n === expectedMembers) return undefined;
  const family = match[3].toLowerCase();
  const candidates = assessments.filter(a => a.recordId && sameFamily(a.title,family)).map(a => a.recordId!);
  const members = candidates.length === expectedMembers ? candidates : undefined;
  return best ? {kind:'best-of',keep:n,expectedMembers,family,members} : {kind:'drop-lowest',drop:n,expectedMembers,family,members};
}
