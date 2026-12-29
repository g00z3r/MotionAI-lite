import { randomUUID } from 'node:crypto';
import type { CourseContact, DraftActivity } from '../../../shared/types';
import { uniqueSourceEvidence } from '../../../shared/syllabusResolution';
import { rowEvidence, type PdfRow } from './pdfLayout';
import { cleanText, nearbyRows, sameTextLane, textKey } from './syllabusContext';
import { explicitContactName } from '../../../shared/courseSource';

const emailPattern = /[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}/g;
const roleLabel = /^\s*(?:course\s+)?(?:coordinator\s*\/\s*)?(instructors?|professors?|teaching assistants?|TAs?)\b(?:\s+(?:information|contacts?))?\s*(?::\s*|$)/i;
const institutionalPolicy = /\b(?:academic (?:accommodations?|integrity|consideration|advising)|student accessibility services|accessibility (?:services|office)|student wellness (?:centre|center|services)|office of the registrar|registrar|ombuds(?:person|man| office)?|dean of students|it help\s*desk|technical support|campus security)\b/i;
const policyRow = (row: PdfRow) => institutionalPolicy.test((row.heading ?? '') + ' ' + row.text);
const namePattern = /^(?:(?:dr|prof)\.?\s+)?[\p{L}][\p{L}.'’–-]*(?:\s+[\p{L}][\p{L}.'’–-]*){1,5}$/iu;
const headingWords = /\b(?:specific|course|information|office|hours|contact|instructors?|assistants?|professor|schedule|policies|email|department|university|lecturers?|teaching|please|term|syllabus|grading|was|will|hall|building|bldg|centre|center|tower|pavilion|wing|complex|library|annex|room|rm|auditorium|theatre|theater|house|commons|plaza|campus|zoom|teams|online|virtual|tba|tbd)\b/i;
const attributeLabel = /^\s*(?:(?:contact\s+)?e-?mail\s*:|office(?: location)?\s*:|(?:(?:TA|instructor|professor)\s+)?(?:office|consultation|student) hours\b)/i;
const personalEmail = /^\s*(?:[-–•▪]\s+)?(?:(?:contact\s+)?e-?mail\s*:\s*)?[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}\s*$/i;
const officeLocation = /^(?:[\p{L}][\p{L} .'-]+\s+)?\([A-Z]{2,8}\)\s+[A-Z]?\d[\w-]*$/u;
const stripTitle = (value: string) => value.replace(/^(?:dr|prof)\.?\s+/i, '');
const sameName = (a: string, b: string) => textKey(stripTitle(a)) === textKey(stripTitle(b));

export function personName(value: string | undefined) {
  const name = cleanText(value ?? '');
  return /^[\p{Lu}]/u.test(name) && namePattern.test(name) && !headingWords.test(name) ? name.slice(0, 150) : undefined;
}

type Role = 'instructor' | 'ta';
type Anchor = { name: string; role: Role; row: PdfRow; start: number; end: number; heading: PdfRow };
const labelRole = (match: RegExpExecArray): Role => /assistant|^ta/i.test(match[1]) ? 'ta' : 'instructor';
const nameFrom = (text: string) => {
  const content = text.replace(/^\s*(?:[-–•▪*]\s+)?(?:name\s*:\s*)?/i, '');
  const [email, ...others] = content.match(emailPattern) ?? [];
  const inline = email && !others.length ? explicitContactName(content, email) : undefined;
  return personName(inline ?? content.split(/[,|;(<]|\s+[–—-]\s+|\b(?:e-?mail|office(?: location| hours)?)\s*:|[\w.%+-]+@/i)[0]);
};
const strongEmailName = (name: string, email: string) => {
  const identifier = (value: string) => value.normalize('NFKD').toLowerCase().replace(/[^a-z]/g, '');
  const parts = stripTitle(name).split(/\s+/).map(identifier).filter(Boolean);
  const first = parts[0], last = parts.at(-1);
  if (!first || !last || parts.length < 2) return false;
  const user = identifier(email.split('@')[0]);
  return [first + last, first[0] + last, last + first, last + first[0], parts.join('')].includes(user);
};

const matchesLane = (anchor: PdfRow, row: PdfRow) => sameTextLane(anchor, row) ||
  anchor.column === row.column && anchor.cells.some(cell => Math.abs(cell.x - row.box.x) <= 26);
const linkedLane = (anchor: Anchor, row: PdfRow) => matchesLane(anchor.row, row) || matchesLane(anchor.heading, row);

function contactAnchors(rows: PdfRow[]) {
  const anchors: Anchor[] = [];
  let scope: { row: PdfRow; role: Role; index: number; named: boolean } | undefined;
  for (const [index, row] of rows.entries()) {
    const label = roleLabel.exec(row.text);
    const trailingRole = !label && !policyRow(row) && /\b(course\s+instructor|instructor|professor|teaching\s+assistant|TA)\b/i.test(row.text) && /[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}/.test(row.text)
      ? /\b(course\s+instructor|instructor|professor|teaching\s+assistant|TA)\b/i.exec(row.text)
      : null;
    if (label && !policyRow(row)) {
      scope = { row, role: labelRole(label), index, named: false };
    } else if (trailingRole) {
      scope = { row, role: labelRole(trailingRole), index, named: false };
    } else if (scope && (policyRow(row) || !nearbyRows(scope.row, row, 190) ||
        row.heading === row.text && row.heading !== scope.row.heading && !attributeLabel.test(row.text))) {
      scope = undefined;
    }
    if (!scope) continue;
    if (officeLocation.test(row.text.trim())) continue;
    const name = nameFrom(label ? row.text.slice(label[0].length) : row.text);
    const previous = anchors.at(-1);
    const inline = !!label || !!trailingRole || row.text.includes('@') && !/\b(?:course|department|program)\s+e-?mail\b/i.test(row.text) || /^\s*name\s*:/i.test(row.text);
    const first = !scope.named && index - scope.index <= 2 && nearbyRows(scope.row, row, 40);
    const aligned = previous && previous.heading === scope.row &&
      previous.row.cells.some(cell => Math.abs(cell.x - row.box.x) <= 25);
    const namedListEntry = aligned && (/^\s*(?:dr|prof)\.?\s/i.test(row.text) || /,\s*(?:Ph\.?D|M\.?Sc|M\.?A|MScOT|BSc)\b/i.test(row.text) ||
      /^\s*(?:e-?mail\s*:\s*)?[\w.%+-]+@/i.test(rows[index + 1]?.text ?? '') ||
      !attributeLabel.test(row.text) && /^\s*office hours\s*:/i.test(rows[index + 1]?.text ?? ''));
    if (!name || !(inline || first || namedListEntry)) continue;
    anchors.push({ name, role: scope.role, row, start: index, end: index + 1, heading: scope.row });
    scope.named = true;
  }
  for (const [index, anchor] of anchors.entries()) {
    while (anchor.end < rows.length && anchor.end < (anchors[index + 1]?.start ?? Infinity) && anchor.end - anchor.start <= 10) {
      const row = rows[anchor.end];
      if (!nearbyRows(rows[anchor.end - 1], row, 32) || !nearbyRows(anchor.row, row, 156) || roleLabel.test(row.text) ||
        policyRow(row) || row.heading === row.text && linkedLane(anchor, row) && !attributeLabel.test(row.text)) break;
      anchor.end++;
    }
  }
  return anchors;
}

function contactLayouts(rows: PdfRow[]) {
  const lanes: PdfRow[][] = [];
  const used = new Map<PdfRow, Set<PdfRow['cells'][number]>>();
  const project = (row: PdfRow, cells: PdfRow['cells']): PdfRow => ({
    ...row, cells, text: cells.map(cell => cell.text).join('\t'),
    originalText: row.originalText ?? row.text, originalBox: row.originalBox ?? row.box,
    box: { ...row.box, x: cells[0].x },
  });
  for (const [index, row] of rows.entries()) {
    const right = row.cells.find((cell, i) => i > 0 && roleLabel.test(cell.text) && cell.x - row.cells[0].x >= 100);
    if (!right || lanes.length >= 30 || used.get(row)?.has(right)) continue;
    const lane: PdfRow[] = [];
    for (const candidate of rows.slice(index, index + 16)) {
      if (!nearbyRows(row, candidate, 155)) break;
      const cells = candidate.cells.filter(cell => cell.x >= right.x - 16);
      if (!cells.length) continue;
      if (lane.length && (roleLabel.test(cells[0].text) || candidate.heading === candidate.text && !attributeLabel.test(candidate.text))) break;
      const consumed = used.get(candidate) ?? new Set();
      for (const cell of cells) consumed.add(cell);
      used.set(candidate, consumed);
      lane.push(project(candidate, cells));
    }
    if (lane.length) lanes.push(lane);
  }
  if (!lanes.length) return [rows];
  const first = rows.flatMap(row => {
    const consumed = used.get(row);
    const cells = consumed ? row.cells.filter(cell => !consumed.has(cell)) : row.cells;
    return cells.length ? [consumed ? project(row, cells) : row] : [];
  });
  return [first, ...lanes];
}

export function courseContacts(rows: PdfRow[], activities: DraftActivity[], saved: CourseContact[] = []) {
  const people: CourseContact[] = [];
  const merge = (entry: Omit<CourseContact,'id'>) => {
    const matches = people.filter(person =>
      (!entry.role || !person.role || entry.role === person.role) &&
      (!entry.name || !person.name || sameName(entry.name, person.name)) &&
      (!entry.email || !person.email || entry.email.toLowerCase() === person.email.toLowerCase()) &&
      (!!entry.email && person.email?.toLowerCase() === entry.email.toLowerCase() ||
       !!entry.name && !!person.name && sameName(entry.name, person.name)));
    const person = matches.length === 1 ? matches[0] : { id: randomUUID(), ...entry };
    if (matches.length !== 1) people.push(person);
    person.name ??= entry.name;
    person.role ??= entry.role;
    person.email ??= entry.email;
    person.office ??= entry.office;
    person.evidence = uniqueSourceEvidence([...(person.evidence ?? []), ...(entry.evidence ?? [])]).slice(0, 30);
    return person;
  };
  const regions = contactLayouts(rows);
  const assigned = new Set<string>();
  const owners = new Map<PdfRow, CourseContact>();
  for (const region of regions) for (const anchor of contactAnchors(region)) {
    const block = region.slice(anchor.start, anchor.end);

    const attributes = block.filter(row => row === anchor.row || linkedLane(anchor, row));
    const emails = [...new Set(attributes.flatMap(row =>
      row === anchor.row || personalEmail.test(row.text) ? row.text.match(emailPattern) ?? [] : []
    ).map(email => email.toLowerCase()))];
    const inline = anchor.row.text.match(emailPattern);
    const named = emails.filter(email => strongEmailName(anchor.name, email));
    const email = inline?.length === 1 ? inline[0].toLowerCase() : emails.length === 1 ? emails[0] : named.length === 1 ? named[0] : undefined;
    if (email) assigned.add(email);
    const office = attributes.map(row => row.text.match(/\boffice(?: location)?\s*:\s*([^\t;|,]+)/i)?.[1] ??
      (officeLocation.test(row.text) ? row.text : undefined)).find(value => value && !/^(?:TBA|TBD|N\/A)$/i.test(value.trim()));
    const person = merge({ name: anchor.name, role: anchor.role, email, office: office?.trim().slice(0, 200),
      evidence: [anchor.heading, anchor.row, ...attributes.filter(row => attributeLabel.test(row.text) || officeLocation.test(row.text) || personalEmail.test(row.text))].map(rowEvidence) });
    for (const row of attributes) if (attributeLabel.test(row.text)) owners.set(row, person);
  }

  for (const activity of activities.filter(row => row.kind === 'officeHours')) {
    const source = activity.evidence?.[0];
    const explicit = personName(activity.person);
    const role = /^TA\b/i.test(activity.title) ? 'ta' : /^Instructor\b/i.test(activity.title) ? 'instructor' : undefined;
    const matching = source ? [...owners].filter(([row, owner]) => row.page === source.page &&
      (!explicit || sameName(explicit, owner.name!)) && (!role || role === owner.role) &&
      (source.locator ? source.locator === row.locator :
        source.box?.y === row.box.y && source.box.x === (row.originalBox ?? row.box).x)) : [];
    const local = matching.length === 1 ? matching[0][1] : undefined;
    const person = local ?? (explicit ? merge({ name: explicit, role, evidence: activity.evidence }) : undefined);
    if (!person) continue;
    activity.person = person.name;
    activity.contactId = person.id;
    if (person.name && !activity.title.includes(person.name)) {
      const [title, ...qualifiers] = activity.title.split(' · ');
      activity.title = [title, person.name, ...qualifiers].join(' · ').slice(0, 150);
    }
    person.evidence = uniqueSourceEvidence([...(person.evidence ?? []), ...(activity.evidence ?? [])]).slice(0, 30);
  }

  for (const row of rows.filter(row => !policyRow(row))) for (const raw of row.text.match(emailPattern) ?? []) {
    const email = raw.toLowerCase();
    if (assigned.has(email) || people.length >= 30) continue;
    const candidates = people.filter(person => person.name && !person.email && strongEmailName(person.name, email) &&
      (personalEmail.test(row.text) && /^\s*(?:contact\s+)?e-?mail\s*:/i.test(row.text) ||
       person.evidence?.some(source => source.page === row.page && !!row.heading && source.heading === row.heading)));
    if (/\b(?:course|department|program|administrative)\s+e-?mail\s*:/i.test(row.text)) {
      merge({ email, role: 'other', evidence: [rowEvidence(row)] });
      assigned.add(email);
      continue;
    }
    const known = saved.filter(person => person.name && person.email?.toLowerCase() === email);
    const inline = personName(explicitContactName(row.text, email));
    const name = candidates.length === 1 ? candidates[0].name : inline ?? (known.length === 1 && !candidates.length ? known[0].name : undefined);
    merge({ email, name, role: candidates.length === 1 ? candidates[0].role : undefined, evidence: [rowEvidence(row)] });
    assigned.add(email);
  }
  const retained = people.slice(0, 30);
  for (const activity of activities) if (activity.contactId && !retained.some(person => person.id === activity.contactId)) delete activity.contactId;
  return retained;
}
