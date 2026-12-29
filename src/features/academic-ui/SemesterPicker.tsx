import { useState } from 'react';
import { dateRange } from './workspaceDates';

type SemesterOption = { id: string; label: string; start: string; end: string };

export function SemesterPicker({ options, current, busy, select }: {
  options: SemesterOption[];
  current: string;
  busy: boolean;
  select: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const terms = query.toLocaleLowerCase().trim().split(/\s+/);
  const rows = options.map(semester => ({ ...semester, dates: dateRange(semester.start, semester.end) }));
  const matches = rows.filter(row => terms.every(term => `${row.label} ${row.dates}`.toLocaleLowerCase().includes(term)));

  return <div className="semester-picker">
    <label className="dialog-search">
      <span className="search-mark" aria-hidden="true"/>
      <span className="sr-only">Find a semester</span>
      <input type="search" placeholder="Find a semester" value={query} onChange={event => setQuery(event.target.value)}/>
    </label>
    {matches.length ? <ul className="semester-options">
      {matches.map(item => <li key={item.id}>
        <button type="button" className="secondary semester-option" aria-current={item.id === current ? 'true' : undefined}
          disabled={busy} onClick={() => select(item.id)}>
          <span className="semester-option-icon" aria-hidden="true"><span className="semester-mark"/></span>
          <span className="semester-option-copy"><strong>{item.label}</strong><small>{item.dates}</small></span>
          {item.id === current ? <span className="active-term">Active</span> : <span className="disclosure-chevron row-chevron" aria-hidden="true"/>}
        </button>
      </li>)}
    </ul> : <p className="empty-line" role="status">No matching semesters.</p>}
  </div>;
}
