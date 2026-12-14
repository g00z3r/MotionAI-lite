import { randomUUID } from 'node:crypto';
import type { CourseContact, DraftActivity } from '../../../shared/types';
import { rowEvidence, type PdfRow } from './pdfLayout';

const emailPattern = /[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}/g;
const roleLabel = /^\s*(?:course\s+)?(instructors?|professors?|teaching assistants?|TAs?)\b(?:\s+information)?\s*(?::\s*|$)/i;
const institutionalPolicy = /\b(?:academic (?:accommodations?|integrity|consideration)|student accessibility services|accessibility (?:services|office)|student wellness (?:centre|center|services)|office of the registrar)\b/i;
const policyRow = (row: PdfRow) => institutionalPolicy.test(row.heading ?? '') || institutionalPolicy.test(row.text);
const namePattern = /^(?:(?:dr|prof)\.?\s+)?[\p{L}][\p{L}.'’–-]*(?:\s+[\p{L}][\p{L}.'’–-]*){1,5}$/iu;
const headingWords = /\b(?:specific|course|information|office|hours|contact|instructors?|assistants?|professor|schedule|policies|email|department|university)\b/i;
const namesMatch = (left: string, right: string) => left.replace(/^(?:dr|prof)\.?\s+/i, '').toLowerCase() === right.replace(/^(?:dr|prof)\.?\s+/i, '').toLowerCase();
const contactRole = (heading?:string) => {
  const label = heading && roleLabel.exec(heading)?.[1];
  return label ? /assistant|^ta/i.test(label) ? 'ta' as const : 'instructor' as const : undefined;
};
const identifier=(value:string)=>value.normalize('NFKD').toLowerCase().replace(/[^a-z]/g,'');
function emailNameScore(name:string,email:string) {
  const parts=name.replace(/^(?:dr|prof)\.?\s+/i,'').split(/\s+/).map(identifier).filter(Boolean);
  const surname=parts.at(-1), first=parts[0];
  if(!surname||!first||parts.length<2)return 0;
  const user=identifier(email.split('@')[0]);
  if([first+surname,first[0]+surname,surname+first,surname+first[0],parts.join('')].includes(user))return 3;
  return surname.length>=3&&user===surname?2:0;
}
export const personName = (value: string | undefined) => {
  const name = value?.replace(/\s+/g, ' ').trim();
  return name && namePattern.test(name) && !headingWords.test(name) ? name.slice(0,150) : undefined;
};

export function courseContacts(rows: PdfRow[], activities: DraftActivity[]) {
  const people: CourseContact[] = [];
  const usedEmails = new Set<string>();
  const merge = (entry: Omit<CourseContact,'id'>) => {
    const matches = people.filter(person =>
      (entry.email && person.email?.toLowerCase() === entry.email.toLowerCase() && (!entry.name || !person.name || namesMatch(entry.name, person.name))) ||
      (entry.name && person.name && namesMatch(entry.name,person.name) && (!entry.email || !person.email || entry.email.toLowerCase() === person.email.toLowerCase())));
    if (matches.length === 1) {
      const person = matches[0];
      person.name ??= entry.name;
      person.role ??= entry.role;
      person.email ??= entry.email;
      person.office ??= entry.office;
      person.evidence = [...(person.evidence ?? []), ...(entry.evidence ?? [])].slice(0, 30);
      return person;
    }
    const person = { id: randomUUID(), ...entry };
    people.push(person);
    return person;
  };
  for (const [i,row] of rows.entries()) {
    const label = roleLabel.exec(row.text);
    const role = contactRole(row.text) ?? contactRole(row.heading);
    if (!role || policyRow(row)) continue;
    const rest = label ? row.text.slice(label[0].length) : row.text.replace(/^\s*name\s*:\s*/i,'');
    const next = rows[i+1];
    const name = personName(rest.split(/[,|;]|\b(?:e-?mail|office(?: location)?)\s*:|[\w.%+-]+@/i)[0]) ||
      (!rest.trim() && next?.page===row.page && next.column===row.column && next.heading===row.heading &&
        Math.abs(next.box.y-row.box.y)<=30 && !policyRow(next) ? personName(next.text) : undefined);
    if (!name) continue;
    const nameRow = rest.trim() ? row : next;
    const following:PdfRow[]=[];
    const afterName=rows.indexOf(nameRow)+1;
    for(const candidate of rows.slice(afterName,afterName+4)){
      if(candidate.page!==row.page||candidate.column!==row.column||candidate.heading!==nameRow.heading||policyRow(candidate)||Math.abs(candidate.box.y-nameRow.box.y)>65||
        roleLabel.test(candidate.text)||personName(candidate.text)&&!/^office tba$/i.test(candidate.text))break;
      if(/^(?:e-?mail|office(?: location)?)\s*:/i.test(candidate.text)||
        /^[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}$/.test(candidate.text.trim())||
        /^(?:[\p{L}][\p{L} .'-]+\s+)?\([A-Z]{2,8}\)\s+[A-Z]?\d[\w-]*$/u.test(candidate.text))following.push(candidate);
      else if(!/^(?:(?:assistant|associate|adjunct|full) professor|faculty of|department of)\b/i.test(candidate.text))break;
    }
    const evidence = [...new Set([row,nameRow,...following])];
    const combined = evidence.map(r => r.text).join('\n');
    const emails = [...new Set(combined.match(emailPattern) ?? [])];
    const email = emails.length===1 ? emails[0] : undefined;
    const hasOtherPerson = rows.some(candidate=>candidate!==nameRow&&candidate.page===nameRow.page&&candidate.heading===nameRow.heading&&
      Math.abs(candidate.box.y-nameRow.box.y)<75&&!!personName(candidate.text)&&!namesMatch(name,personName(candidate.text)!));
    const bound = email && (!hasOtherPerson || emailNameScore(name,email)>=2 || nameRow.text.includes(email)) ? email : undefined;
    if(bound) usedEmails.add(bound.toLowerCase());
    const office = combined.match(/\boffice(?: location)?\s*:\s*([^\n;|,]+)/i)?.[1]?.trim().slice(0,200)||following.find(candidate=>/\([A-Z]{2,8}\)\s+[A-Z]?\d/.test(candidate.text))?.text.slice(0,200);
    merge({ name, role, email:bound, office, evidence:evidence.map(rowEvidence) });
  }
  for (const activity of activities.filter(a => a.kind==='officeHours')) {
    const name = personName(activity.person);
    if (!name) continue;
    const role = /^TA\b/i.test(activity.title) ? 'ta' : /^Instructor\b/i.test(activity.title) ? 'instructor' : undefined;
    activity.contactId = merge({name,role,evidence:activity.evidence}).id;
  }
  for (const row of rows.filter(row => !policyRow(row))) for (const email of row.text.match(emailPattern) ?? []) {
    if (usedEmails.has(email.toLowerCase()) || people.length >= 30) continue;
    const role=contactRole(row.text)??contactRole(row.heading);
    const candidates=people.flatMap(person=>{
      if(!person.name||person.email||role&&person.role&&person.role!==role)return [];
      const nameScore=emailNameScore(person.name,email);
      const sameSection=!!row.heading&&person.evidence?.some(source=>source.heading===row.heading);
      const score=nameScore+(role&&person.role===role?1:0)+(sameSection?1:0);
      return nameScore>=2&&score>=3?[{person,score}]:[];
    }).sort((a,b)=>b.score-a.score);
    if(candidates[0]&&candidates[0].score>(candidates[1]?.score??0)){
      const {person}=candidates[0];
      merge({name:person.name,email,role:person.role??role,evidence:[rowEvidence(row)]});
    }else merge({email,role,evidence:[rowEvidence(row)]});
    usedEmails.add(email.toLowerCase());
  }
  const retained = people.slice(0,30);
  for (const activity of activities) if (activity.contactId && !retained.some(p => p.id===activity.contactId)) delete activity.contactId;
  return retained;
}
