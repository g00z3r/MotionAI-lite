import { useState, type ReactNode } from 'react';
import { parse as parseDate } from 'chrono-node';
import { deadlineStates, type AnswerOf, type HumanAnswer, type HumanAssessment, type HumanDeadline, type HumanGradingRule } from '../core/humanSchema';
import type { Period } from '../core/interpreters';

export const deadlineLabels: Record<HumanDeadline['state'], string> = {
  exact: 'Exact date', 'date-time': 'Exact date and time', range: 'Date range', week: 'Week number', recurring: 'Recurring deadline',
  relative: 'Relative deadline', class: 'During class', tutorial: 'During tutorial', 'exam-period': 'During examination period',
  registrar: 'Registrar scheduled', tbd: 'To be determined', unannounced: 'Not yet announced', 'not-specified': 'Not specified in syllabus',
  'not-applicable': 'Not applicable', ambiguous: 'Ambiguous or conflicting', insufficient: 'Insufficient evidence',
};
const clock = (n: number) => String(n).padStart(2, '0');
const localDate = (value: Date) => [value.getFullYear(), clock(value.getMonth() + 1), clock(value.getDate())].join('-');
const noDate: HumanDeadline = { state: 'insufficient' };
const categories = ['', 'assignment', 'essay', 'project', 'presentation', 'lab report', 'quiz', 'midterm', 'exam', 'participation', 'other'];
const number = (s: string) => s === '' ? undefined : Number(s);
const percent = (s: string) => number(s) ?? null;

export function describeDeadline(d: HumanDeadline) {
  if (d.state === 'exact' || d.state === 'date-time' || d.state === 'range') return [d.date, d.time, d.end && 'through ' + d.end, d.tentative && '(tentative)'].filter(Boolean).join(' ');
  return [deadlineLabels[d.state], d.week && String(d.week), d.wording, d.resolved && 'Proposed ' + d.resolved].filter(Boolean).join(' · ');
}
function Text({ label, value, change, type = 'text', list }: { label: string; value?: string; change: (text: string) => void; type?: string; list?: string }) {
  return <label>{label}<input type={type} list={list} value={value ?? ''} onChange={e => change(e.target.value)}/></label>;
}
function Numeric({ label, value, change, minimum = 0, maximum = 100, step = 'any' }:
  { label: string; value?: number | null; change: (text: string) => void; minimum?: number; maximum?: number; step?: string }) {
  return <label>{label}<input type="number" min={minimum} max={maximum} step={step} value={value ?? ''} onChange={e => change(e.target.value)}/></label>;
}
function Choose<T extends string>({ label, value, choices, change }: { label: string; value: T; choices: readonly (T | readonly [T, string])[]; change: (value: T) => void }) {
  return <label>{label}<select value={value} onChange={e => change(e.target.value as T)}>{choices.map(option => {
    const [id, text] = typeof option === 'string' ? [option, option] : option;
    return <option key={id} value={id}>{text || 'Unspecified'}</option>;
  })}</select></label>;
}
function Check({ label, value, change }: { label: string; value?: boolean; change: (value: boolean) => void }) {
  return <label className="check"><input type="checkbox" checked={!!value} onChange={e => change(e.target.checked)}/>{label}</label>;
}
function Small({ children, action, disabled }: { children: ReactNode; action: () => void; disabled?: boolean }) {
  return <button type="button" className="secondary small" disabled={disabled} onClick={action}>{children}</button>;
}

export function DeadlineEditor({ value, change, period }: { value: HumanDeadline; change: (d: HumanDeadline) => void; period: Period }) {
  const [wording, setWording] = useState('');
  const [message, setMessage] = useState('');
  const exact = ['exact', 'date-time', 'range'].includes(value.state);
  function interpret() {
    const input = wording.trim();
    if (!input) return;
    const semantic = /\bregistrar\b/i.test(input) ? 'registrar' : /exam(?:ination)? period/i.test(input) ? 'exam-period'
      : /\bTBD\b|to be determined/i.test(input) ? 'tbd' : /\bTBA\b|to be announced/i.test(input) ? 'unannounced'
        : /\bduring (?:the )?tutorial/i.test(input) ? 'tutorial' : /\bduring (?:the )?(?:class|lecture)/i.test(input) ? 'class'
          : /\bevery\b|\bweekly\b/i.test(input) ? 'recurring' : /\b(?:after|before)\b/i.test(input) ? 'relative' : undefined;
    if (semantic) { change({ state: semantic, wording: input }); setMessage('Date state set.'); return; }
    const week = input.match(/\bweek\s+(\d+)\b/i);
    if (week) { change({ state: 'week', week: Number(week[1]), wording: input }); setMessage('Course week set.'); return; }
    const reference = new Date(period.start + 'T12:00:00');
    const candidates = [0, 1, -1].flatMap(offset => {
      const anchor = new Date(reference);
      anchor.setFullYear(reference.getFullYear() + offset);
      return parseDate(input, anchor).filter(d => d.start.isCertain('day') && d.start.isCertain('month')).map(d => ({
        date: localDate(d.start.date()), end: d.end && localDate(d.end.date()),
        time: d.start.isCertain('hour') ? clock(d.start.get('hour')!) + ':' + clock(d.start.get('minute') ?? 0) : undefined,
        yearGiven: d.start.isCertain('year'),
      }));
    });
    const date = candidates.find(c => c.yearGiven || c.date >= period.start && c.date <= period.end);
    if (!date) { setMessage('Enter a month and day in the course term, add a year, or choose a date state.'); return; }
    change(date.end ? { state: 'range', date: date.date, end: date.end, wording: input } : date.time
      ? { state: 'date-time', date: date.date, time: date.time, wording: input } : { state: 'exact', date: date.date, wording: input });
    setMessage(date.yearGiven ? 'Date entered.' : 'Year suggested from the course term. Check the date below.');
  }
  function stateChange(state: HumanDeadline['state']) {
    if (state === 'exact' || state === 'date-time' || state === 'range') change({ state, date: value.date ?? value.resolved,
      time: state === 'date-time' ? value.time : undefined, end: state === 'range' ? value.end : undefined,
      wording: value.wording, tentative: value.tentative });
    else change({ state, wording: value.wording, week: state === 'week' ? value.week : undefined });
  }
  return <div className="human-date">
    <div className="row"><Text label="Enter a date or phrase" value={wording} change={setWording}/><Small action={interpret} disabled={!wording.trim()}>Interpret</Small></div>
    {message && <p className="muted" role="status">{message}</p>}
    <div className="human-fields">
      <Choose label="Date state" value={value.state} choices={deadlineStates.map(s => [s, deadlineLabels[s]] as const)} change={stateChange}/>
      {exact && <Text label={value.state === 'range' ? 'First date' : 'Date'} type="date" value={value.date} change={date => change({ ...value, date: date || undefined })}/>}
      {value.state === 'date-time' && <Text label="Time" type="time" value={value.time} change={time => change({ ...value, time: time || undefined })}/>}
      {value.state === 'range' && <Text label="Last date" type="date" value={value.end} change={end => change({ ...value, end: end || undefined })}/>}
      {value.state === 'week' && <Numeric label="Course week" value={value.week} minimum={1} maximum={500} step="1" change={week => change({ ...value, week: number(week) })}/>}
      <Text label="Original wording or pattern" value={value.wording} change={wording => change({ ...value, wording })}/>
      {!exact && <Text label="Resolved date, if supported" type="date" value={value.resolved} change={resolved => change({ ...value, resolved: resolved || undefined })}/>}
    </div>
    {exact && <Check label="Tentative date" value={value.tentative} change={tentative => change({ ...value, tentative })}/>}
  </div>;
}

function newAssessment(title = ''): HumanAssessment {
  return { id: crypto.randomUUID(), title, category: '', weight: null, deadline: noDate };
}

export function assessmentTotal(items: HumanAssessment[]) {
  return items.filter(a => !a.parent && !a.optional && !a.informational && a.weight !== null).reduce((sum, a) => sum + (a.weight ?? 0), 0);
}

function AssessmentsEditor({ items, change, period }: { items: HumanAssessment[]; change: (items: HumanAssessment[]) => void; period: Period }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string>();
  const [category, setCategory] = useState('');
  const [bulkWeight, setBulkWeight] = useState<number | null>(null);
  const [bulkDate, setBulkDate] = useState<HumanDeadline>(noDate);
  const [recurrence, setRecurrence] = useState('Weekly');
  const [mergeNote, setMergeNote] = useState('');
  const active = items.filter(a => selected.includes(a.id));
  const groups = items.filter(a => a.group);
  const patch = (id: string, part: Partial<HumanAssessment>) => change(items.map(item => item.id === id ? { ...item, ...part } : item));
  const bulk = (part: Partial<HumanAssessment>) => change(items.map(item => selected.includes(item.id) ? { ...item, ...part } : item));
  const remove = (id: string) => { change(items.filter(a => a.id !== id).map(a => a.parent === id ? { ...a, parent: undefined } : a)); setSelected(selected.filter(x => x !== id)); };
  function move(index: number, offset: number) {
    const next = [...items];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    change(next);
  }
  function group() {
    const total = active.reduce((sum, a) => sum + (a.weight ?? 0), 0);
    const weight = total <= 100 && active.every(a => a.weight !== null && !a.parent && !a.optional && !a.informational) ? total : null;
    const parent = { ...newAssessment('New group'), weight, group: { distribution: 'unknown' as const, count: active.length } };
    change([parent, ...items.map(a => selected.includes(a.id) ? { ...a, parent: parent.id } : a)]);
    setExpanded(parent.id);
  }
  function split(item: HumanAssessment) {
    const child = { ...newAssessment(item.title + ' — part 1'), parent: item.id, deadline: item.deadline, category: item.category };
    change(items.flatMap(a => a.id === item.id ? [
      { ...a, deadline: noDate, group: { count: 2, distribution: 'unknown' as const } },
      child, { ...newAssessment(item.title + ' — part 2'), parent: item.id, category: item.category },
    ] : [a]));
  }
  function merge() {
    const [keeper, ...duplicates] = active;
    const valueConflict = duplicates.some(a => a.weight !== null && keeper.weight !== null && a.weight !== keeper.weight ||
      a.deadline.date && keeper.deadline.date && a.deadline.date !== keeper.deadline.date);
    const winner = { ...keeper, weight: keeper.weight ?? duplicates.find(a => a.weight !== null)?.weight ?? null,
      deadline: keeper.deadline.state === 'insufficient' ? duplicates.find(a => a.deadline.state !== 'insufficient')?.deadline ?? keeper.deadline : keeper.deadline };
    change(items.filter(a => !duplicates.some(d => d.id === a.id)).map(a => a.id === keeper.id ? winner : a));
    setSelected([keeper.id]);
    setExpanded(keeper.id);
    setMergeNote(valueConflict ? 'The selected rows disagreed. Check the merged weight and deadline against the source.' : 'Merged into ' + keeper.title + '.');
  }
  function distribution(group: HumanAssessment, mode: NonNullable<HumanAssessment['group']>['distribution']) {
    if (mode !== 'equal') { patch(group.id, { group: { ...group.group!, distribution: mode, itemWeight: null } }); return; }
    const children = items.filter(a => a.parent === group.id);
    const n = group.group?.count ?? children.length;
    const itemWeight = group.weight !== null && n > 0 ? group.weight / n : null;
    change(items.map(a => a.id === group.id ? { ...a, group: { ...a.group!, distribution: mode, itemWeight } }
      : a.parent === group.id && itemWeight !== null ? { ...a, weight: itemWeight } : a));
  }
  return <div className="stack">
    <div className="row"><strong>Top-level weight {Number(assessmentTotal(items).toFixed(4))}%</strong>
      <span className="muted">Children contribute through their parent group.</span><Small action={() => change([...items, newAssessment()])}>Add assessment</Small>
      <Small action={() => setSelected(selected.length === items.length ? [] : items.map(a => a.id))} disabled={!items.length}>{selected.length === items.length && items.length ? 'Clear selection' : 'Select all'}</Small></div>
    {active.length > 0 && <details open className="human-box"><summary>{active.length} selected</summary>
      <div className="row">
        <Small action={group} disabled={active.length < 2 || active.some(a => !!a.group)}>Group selected</Small>
        <Small action={() => bulk({ parent: undefined })} disabled={!active.some(a => a.parent)}>Ungroup selected</Small>
        <Small action={merge} disabled={active.length < 2 || active.some(a => !!a.group)}>Merge duplicates</Small>
      </div>
      <div className="row">
        <Choose label="Shared category" value={category} choices={categories} change={setCategory}/><Small action={() => bulk({ category })}>Apply category</Small>
        <Numeric label="Weight for each selected (%)" value={bulkWeight} change={s => setBulkWeight(percent(s))}/><Small action={() => bulk({ weight: bulkWeight })}>Apply weight</Small>
        <Small action={() => bulk({ weight: bulkWeight === null ? null : bulkWeight / active.length })} disabled={bulkWeight === null}>Divide total equally</Small>
      </div>
      <details><summary>Bulk dates and recurrence</summary><DeadlineEditor value={bulkDate} change={setBulkDate} period={period}/>
        <Small action={() => bulk({ deadline: bulkDate })}>Apply deadline</Small>
        <div className="row"><Text label="Shared recurrence" value={recurrence} change={setRecurrence}/>
          <Small action={() => { change(items.map(a => !selected.includes(a.id) ? a : a.group
            ? { ...a, group: { ...a.group, recurrence } } : { ...a, deadline: { state: 'recurring', wording: recurrence } })); }}
            disabled={!recurrence.trim()}>Apply recurrence</Small></div>
      </details>
    </details>}
    {mergeNote && <p className="warn-box" role="status">{mergeNote}</p>}
    <datalist id="human-categories">{categories.filter(Boolean).map(c => <option key={c} value={c}/>)}</datalist>
    {items.map((item, index) => <div className="human-box" key={item.id}>
      <div className="human-item-row">
        <input type="checkbox" aria-label={'Select ' + (item.title || 'new assessment')} checked={selected.includes(item.id)}
          onChange={e => setSelected(e.target.checked ? [...selected, item.id] : selected.filter(a => a !== item.id))}/>
        <Text label={item.group ? 'Group name' : 'Assessment name'} value={item.title} change={title => patch(item.id, { title })}/>
        <Numeric label="Weight (%)" value={item.weight} change={s => patch(item.id, { weight: percent(s) })}/>
        <span>{item.parent ? 'In ' + (groups.find(g => g.id === item.parent)?.title ?? 'group') : item.group ? 'Group' : describeDeadline(item.deadline)}</span>
        <Small action={() => setExpanded(expanded === item.id ? undefined : item.id)}>{expanded === item.id ? 'Hide details' : 'Details'}</Small>
      </div>
      {expanded === item.id && <div className="stack human-indented">
        <div className="human-fields"><Text label="Category" value={item.category} change={category => patch(item.id, { category })} list="human-categories"/>
          <Text label="Release date" type="date" value={item.release} change={release => patch(item.id, { release: release || undefined })}/>
          {!item.group && <Choose label="Parent group" value={item.parent ?? ''} choices={[['', 'None'], ...groups.map(g => [g.id, g.title] as const)]}
            change={parent => patch(item.id, { parent: parent || undefined })}/>}
        </div>
        <DeadlineEditor value={item.deadline} change={deadline => patch(item.id, { deadline })} period={period}/>
        {item.group && <div className="human-fields">
          <Choose label="Child weights" value={item.group.distribution} choices={[['unknown', 'Unknown'], ['equal', 'Equal · calculate child weights'], ['individual', 'Individual weights']]}
            change={mode => distribution(item, mode)}/>
          <Numeric label="Number of items" value={item.group.count} minimum={1} maximum={500} step="1" change={s => patch(item.id, { group: { ...item.group!, count: number(s) } })}/>
          <Numeric label="Explicit weight per item (%)" value={item.group.itemWeight} change={s => patch(item.id, { group: { ...item.group!, itemWeight: percent(s) } })}/>
          <Numeric label="Best of · keep" value={item.group.bestOf} minimum={1} maximum={500} step="1" change={s => patch(item.id, { group: { ...item.group!, bestOf: number(s) } })}/>
          <Numeric label="Drop lowest · count" value={item.group.drop} minimum={1} maximum={500} step="1" change={s => patch(item.id, { group: { ...item.group!, drop: number(s) } })}/>
          <Text label="Recurrence pattern" value={item.group.recurrence} change={recurrence => patch(item.id, { group: { ...item.group!, recurrence } })}/>
        </div>}
        <div className="row">
          <Check label="Optional" value={item.optional} change={optional => patch(item.id, { optional })}/>
          <Check label="Informational" value={item.informational} change={informational => patch(item.id, { informational })}/>
          <Small action={() => move(index, -1)} disabled={index === 0}>Move up</Small>
          <Small action={() => move(index, 1)} disabled={index === items.length - 1}>Move down</Small>
          <Small action={() => change([...items.slice(0, index + 1), { ...item, id: crypto.randomUUID() }, ...items.slice(index + 1)])}>Duplicate</Small>
          {!item.group && !item.parent && <Small action={() => split(item)}>Split into parts</Small>}
          {item.group && <Small action={() => items.some(a => a.parent === item.id) ? remove(item.id) : patch(item.id, { group: undefined })}>Remove grouping</Small>}
          <Small action={() => remove(item.id)}>Remove {item.group ? 'group' : 'assessment'}</Small>
        </div>
      </div>}
    </div>)}
  </div>;
}

const newRule: HumanGradingRule = { label: '', kind: 'standard', target: '', weight: null, condition: '', destination: '' };
const ruleKinds: [HumanGradingRule['kind'], string][] = [
  ['standard', 'Standard weight'], ['bestOf', 'Best of N'], ['dropLowest', 'Drop lowest'], ['redistribution', 'Redistribute weight'],
  ['bonus', 'Bonus marks'], ['minimum', 'Minimum to pass'], ['conditional', 'Conditional rule'], ['other', 'Other'],
];
function GradingEditor({ value, change }: { value: AnswerOf<'grading'>['value']; change: (value: AnswerOf<'grading'>['value']) => void }) {
  const patch = (index: number, scheme: Partial<(typeof value.schemes)[number]>) => change({ ...value, schemes: value.schemes.map((s, i) => i === index ? { ...s, ...scheme } : s) });
  return <div className="stack">
    <div className="human-fields">
      <Choose label="Grading mode" value={value.mode} choices={[['weighted', 'Weighted'], ['schemes', 'Alternative schemes'], ['passFail', 'Pass / fail'],
        ['informational', 'Informational'], ['unknown', 'Unknown']]} change={mode => change({ ...value, mode })}/>
      <Choose label="Scheme selection" value={value.selection ?? ''} choices={[['', 'Unspecified'], ['highest', 'Automatically use best scheme'],
        ['studentChoice', 'Student choice'], ['conditional', 'Conditional']]} change={selection => change({ ...value, selection: selection || undefined })}/>
      <Text label="Policy notes or conditions" value={value.notes} change={notes => change({ ...value, notes })}/>
    </div>
    {value.schemes.map((scheme, i) => {
      const total = scheme.rules.filter(r => !['bonus', 'minimum', 'redistribution'].includes(r.kind)).reduce((n, r) => n + (r.weight ?? 0), 0);
      const unknown = scheme.rules.filter(r => r.weight === null && !['minimum', 'redistribution'].includes(r.kind)).length;
      return <div className="human-box" key={i}><div className="row">
        <Text label="Scheme name" value={scheme.label} change={label => patch(i, { label })}/>
        <strong className={Math.abs(total - 100) > .01 || unknown ? 'error' : ''}>{Number(total.toFixed(3))}% counted{unknown ? ' · ' + unknown + ' unknown weights' : ''}</strong>
        <Small action={() => change({ ...value, schemes: value.schemes.filter((_, j) => j !== i) })}>Remove scheme</Small>
      </div>
      <table className="human-grading"><thead><tr><th>Component</th><th>Rule</th><th>Weight (%)</th><th>Options</th></tr></thead><tbody>
        {scheme.rules.map((r, j) => {
          const set = (p: Partial<HumanGradingRule>) => patch(i, { rules: scheme.rules.map((v, k) => j === k ? { ...v, ...p } : v) });
          return <tr key={j}><td><Text label="Component name" value={r.label} change={label => set({ label })}/></td>
            <td><Choose label="Rule type" choices={ruleKinds} value={r.kind} change={kind => set({ kind })}/></td>
            <td><Numeric label="Weight or threshold" value={r.weight} change={s => set({ weight: percent(s) })}/></td>
            <td><details><summary>Rule details</summary><div className="human-fields">
              <Text label="Applies to" value={r.target} change={target => set({ target })}/>
              <Text label="Condition" value={r.condition} change={condition => set({ condition })}/>
              <Text label="Redistribution destination" value={r.destination} change={destination => set({ destination })}/>
              <Numeric label="Keep" value={r.keep} minimum={1} maximum={500} step="1" change={s => set({ keep: number(s) })}/>
              <Numeric label="Of total" value={r.of} minimum={1} maximum={500} step="1" change={s => set({ of: number(s) })}/>
              <Numeric label="Drop" value={r.drop} minimum={1} maximum={500} step="1" change={s => set({ drop: number(s) })}/>
              <Numeric label="Per item (%)" value={r.perItem} change={s => set({ perItem: percent(s) })}/>
            </div><Small action={() => patch(i, { rules: scheme.rules.filter((_, k) => j !== k) })}>Remove rule</Small></details></td></tr>;
        })}
      </tbody></table>
      <Small action={() => patch(i, { rules: [...scheme.rules, newRule] })}>Add rule</Small></div>;
    })}
    <div><Small action={() => change({ ...value, schemes: [...value.schemes, { label: 'Scheme ' + (value.schemes.length + 1), rules: [] }] })}>Add grading scheme</Small></div>
  </div>;
}

function ContactsEditor({ items, change }: { items: AnswerOf<'contacts'>['items']; change: (items: AnswerOf<'contacts'>['items']) => void }) {
  return <div className="stack">
    {items.map((c, i) => {
      const set = (p: Partial<typeof c>) => change(items.map((v, j) => j === i ? { ...v, ...p } : v));
      return <div className="human-box human-fields" key={i}>
        <Text label="Name" value={c.name} change={name => set({ name })}/>
        <Choose label="Role" choices={[['instructor', 'Instructor'], ['ta', 'Teaching assistant'], ['other', 'Other']]} value={c.role} change={role => set({ role })}/>
        <Text label="Email" type="email" value={c.email} change={email => set({ email })}/>
        <Text label="Office" value={c.office} change={office => set({ office })}/>
        <Text label="Notes" value={c.notes} change={notes => set({ notes })}/>
        <Small action={() => change(items.filter((_, j) => j !== i))}>Remove contact</Small>
      </div>;
    })}
    <div><Small action={() => change([...items, { name: '', role: 'instructor', email: '', office: '', notes: '' }])}>Add contact</Small></div>
  </div>;
}
const scheduleKinds: [AnswerOf<'schedule'>['items'][number]['kind'], string][] = [
  ['lecture', 'Lecture'], ['tutorial', 'Tutorial'], ['lab', 'Lab'], ['seminar', 'Seminar'], ['workshop', 'Workshop'], ['class', 'Class'],
  ['officeHours', 'Office hours'], ['review', 'Review'], ['help', 'Help session'], ['reading', 'Reading'], ['preparation', 'Preparation'],
  ['assessment', 'Assessment schedule'], ['topic', 'Weekly topic'], ['break', 'Holiday or break'], ['week', 'Reading week or term week'],
  ['cancellation', 'Cancellation'], ['exam-period', 'Examination period'], ['other', 'Other'],
];
function ScheduleEditor({ items, change }: { items: AnswerOf<'schedule'>['items']; change: (items: AnswerOf<'schedule'>['items']) => void }) {
  return <div className="stack">
    {items.map((a, i) => {
      const set = (p: Partial<typeof a>) => change(items.map((v, j) => j === i ? { ...v, ...p } : v));
      return <details className="human-box" key={i} open={!a.title || undefined}>
        <summary>{a.title || 'New schedule entry'}{a.start ? ' · ' + a.start : ''}</summary>
        <div className="human-fields">
          <Text label="Name" value={a.title} change={title => set({ title })}/>
          <Choose label="Type" choices={scheduleKinds} value={a.kind} change={kind => set({ kind })}/>
          <Text label="First date" type="date" value={a.start} change={start => set({ start: start || undefined })}/>
          <Text label="Last date" type="date" value={a.end} change={end => set({ end: end || undefined })}/>
          <Text label="Start time" type="time" value={a.startTime} change={startTime => set({ startTime: startTime || undefined })}/>
          <Text label="End time" type="time" value={a.endTime} change={endTime => set({ endTime: endTime || undefined })}/>
          <Numeric label="Course week" minimum={1} maximum={500} step="1" value={a.week} change={s => set({ week: number(s) })}/>
          <Numeric label="Repeat every N weeks" minimum={1} maximum={500} step="1" value={a.interval} change={s => set({ interval: number(s) })}/>
          <Text label="Location" value={a.location} change={location => set({ location })}/>
          <Text label="Notes" value={a.notes} change={notes => set({ notes })}/>
        </div><div className="row">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((label, index) => {
          const day = index + 1, days = a.weekdays ?? [];
          return <Check key={label} label={label} value={days.includes(day)} change={checked => set({ weekdays: checked ? [...days, day].sort((x, y) => x - y) : days.filter(d => d !== day) })}/>;
        })}<Small action={() => change(items.filter((_, j) => j !== i))}>Remove entry</Small></div>
      </details>;
    })}
    <div><Small action={() => change([...items, { kind: 'lecture', title: '', location: '', notes: '' }])}>Add schedule entry</Small></div>
  </div>;
}

export function HumanEditor({ answer, change, period }: { answer: HumanAnswer; change: (a: HumanAnswer) => void; period: Period }) {
  switch (answer.kind) {
    case 'deadline': return <DeadlineEditor value={answer.value} change={value => change({ ...answer, value })} period={period}/>;
    case 'weight': return <Numeric label="Weight (%) · leave blank if unknown" value={answer.value} change={s => change({ ...answer, value: percent(s) })}/>;
    case 'identity': return <div className="human-fields">
      <Text label="Course code" value={answer.code} change={code => change({ ...answer, code })}/>
      <Text label="Course title" value={answer.title} change={title => change({ ...answer, title })}/>
      <Text label="Semester" value={answer.term} change={term => change({ ...answer, term })}/>
      <Text label="Academic year" value={answer.academicYear} change={academicYear => change({ ...answer, academicYear })}/>
    </div>;
    case 'assessments': return <AssessmentsEditor items={answer.items} change={items => change({ ...answer, items })} period={period}/>;
    case 'grading': return <GradingEditor value={answer.value} change={value => change({ ...answer, value })}/>;
    case 'contacts': return <ContactsEditor items={answer.items} change={items => change({ ...answer, items })}/>;
    case 'schedule': return <ScheduleEditor items={answer.items} change={items => change({ ...answer, items })}/>;
    case 'discovery': return <div className="stack">
      <Check label="I reviewed the entire page for missing or misinterpreted content" value={answer.complete} change={complete => change({ ...answer, complete })}/>
      <label>What was missed or misread?<textarea rows={2} value={answer.findings} onChange={e => change({ ...answer, findings: e.target.value })}/></label>
      <details open><summary>Assessments and deadlines on this page</summary><AssessmentsEditor items={answer.items} change={items => change({ ...answer, items })} period={period}/></details>
      <details><summary>Add missing grading rules</summary><GradingEditor value={answer.grading ?? { mode: 'unknown', notes: '', schemes: [] }} change={grading => change({ ...answer, grading })}/></details>
      <details><summary>Add missing schedule entries</summary><ScheduleEditor items={answer.schedule ?? []} change={schedule => change({ ...answer, schedule })}/></details>
      <details><summary>Add missing contacts</summary><ContactsEditor items={answer.contacts ?? []} change={contacts => change({ ...answer, contacts })}/></details>
    </div>;
  }
}
