import { WorkspaceDateField } from './WorkspaceDateField';
import { useState } from 'react';
import { publishedTerms, schools, type RegistrarTerm, type SchoolId } from '../../../shared/registrarDates';
import { dateRange } from './workspaceDates';

export function RegistrarDatePicker({ apply }: { apply: (term: RegistrarTerm) => void }) {
  const [school, setSchool] = useState<SchoolId | ''>('');
  const [updated, setUpdated] = useState<Partial<Record<SchoolId, RegistrarTerm[]>>>({});
  const [selected, setSelected] = useState<RegistrarTerm>();
  const terms = school ? updated[school] ?? publishedTerms[school] : [];
  return <div className="registrar-picker">
    <label>School<select value={school} onChange={event => {
      const id = event.target.value as SchoolId | '';
      setSchool(id);
      setSelected(undefined);
      if (id && !updated[id]) {
        void fetch('/api/registrar-dates/' + id).then(response => response.ok ? response.json() : []).then((rows: RegistrarTerm[]) => {
          if (rows.length) setUpdated(previous => ({ ...previous, [id]: rows }));
        }).catch(() => {});
      }
    }}>
      <option value="">Enter dates manually</option>
      {schools.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
    </select></label>
    {school && <label>Published term<select value={selected?.label ?? ''} onChange={event => {
      const term = terms.find(row => row.label === event.target.value);
      setSelected(term);
      if (term) apply(term);
    }}>
      <option value="">Choose a term</option>
      {terms.map(row => <option key={row.label} value={row.label}>{row.label}</option>)}
    </select></label>}
    {selected && <p className="quiet registrar-source">{dateRange(selected.start, selected.end)} · <a href={selected.source}
      target="_blank" rel="noreferrer">Registrar calendar</a>. Check dates for your program.</p>}
  </div>;
}

export function SemesterSetupFields({ autoFocus }: { autoFocus?: boolean }) {
  const [label, setLabel] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  return <>
    <RegistrarDatePicker apply={term => {
      setLabel(term.label);
      setStart(term.start);
      setEnd(term.end);
    }}/>
    <label>Semester name<input name="label" maxLength={80} required placeholder="Winter 2027" autoFocus={autoFocus}
      value={label} onChange={event => setLabel(event.target.value)}/></label>
    <div className="form-grid">
      <label>First day<WorkspaceDateField name="start" type="date" required value={start} onChange={event => setStart(event.target.value)}/></label>
      <label>Last day<WorkspaceDateField name="end" type="date" min={start || undefined} required value={end} onChange={event => setEnd(event.target.value)}/></label>
    </div>
  </>;
}
