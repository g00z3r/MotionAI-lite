import type { CourseContact, CourseDetails, SourceEvidence } from '../../../shared/types';

export function editableContacts(details?: CourseDetails): CourseContact[] {
  if (details?.people) return details.people;
  const names = details?.instructors || [];
  const contacts = (details?.contacts || []).flatMap(text => text.match(/[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}/g) || []);
  return [
    ...names.map((name, i) => ({ id: 'legacy-name-' + i, name, role: 'instructor' as const })),
    ...[...new Set(contacts)].map((email, i) => ({ id: 'legacy-email-' + i, email }))
  ].slice(0, 30);
}

const roleLabel = (role?: CourseContact['role']) =>
  role === 'instructor' ? 'Instructor' : role === 'ta' ? 'Teaching assistant' : role === 'other' ? 'Other' : 'Contact';

export function CourseContacts({
  people,
  onChange,
  onSource,
  onFocusSource
}: {
  people: CourseContact[];
  onChange: (people: CourseContact[]) => void;
  onSource?: (source: SourceEvidence) => void;
  onFocusSource?: (sources?: SourceEvidence[]) => void;
}) {
  const update = (id: string, patch: Partial<CourseContact>) =>
    onChange(people.map(person => (person.id === id ? { ...person, ...patch } : person)));

  return (
    <div className="course-contacts-editor">
      <div className="section-heading">
        <div>
          <h4>Course contacts</h4>
          <p className="quiet">Instructors, teaching assistants, and office locations.</p>
        </div>
        <button
          type="button"
          className="secondary"
          disabled={people.length >= 30}
          onClick={() => onChange([...people, { id: crypto.randomUUID(), role: 'instructor' }])}
        >
          + Add contact
        </button>
      </div>

      {!people.length && <p className="quiet">No contacts added yet.</p>}

      <div className="contact-editor-list">
        {people.map(person => (
          <article
            key={person.id}
            className="contact-editor-card"
            onFocus={() => onFocusSource?.(person.evidence)}
          >
            <div className="contact-editor-header">
              <div className="contact-editor-title">
                <span className="contact-avatar" aria-hidden="true">
                  {(person.name || person.email || '?').trim().charAt(0).toUpperCase()}
                </span>
                <div>
                  <strong>{person.name || person.email || 'New contact'}</strong>
                  <span className="contact-role-pill">{roleLabel(person.role)}</span>
                </div>
              </div>
              <button
                type="button"
                className="text-button danger"
                onClick={() => onChange(people.filter(row => row.id !== person.id))}
              >
                Remove
              </button>
            </div>

            <div className="form-grid">
              <label>
                Name
                <input
                  maxLength={150}
                  placeholder="Dr. Jane Smith"
                  value={person.name || ''}
                  onChange={e => update(person.id, { name: e.target.value || undefined })}
                />
              </label>
              <label>
                Role
                <select
                  value={person.role || ''}
                  onChange={e => update(person.id, { role: (e.target.value || undefined) as CourseContact['role'] })}
                >
                  <option value="">Unspecified</option>
                  <option value="instructor">Instructor</option>
                  <option value="ta">Teaching assistant</option>
                  <option value="other">Other</option>
                </select>
              </label>
              <label>
                Email
                <input
                  type="email"
                  maxLength={250}
                  placeholder="name@university.ca"
                  value={person.email || ''}
                  onChange={e => update(person.id, { email: e.target.value || undefined })}
                />
              </label>
              <label>
                Office location
                <input
                  maxLength={200}
                  placeholder="e.g. CNH 228 or Zoom"
                  value={person.office || ''}
                  onChange={e => update(person.id, { office: e.target.value || undefined })}
                />
              </label>
            </div>
            <label className="contact-other-field">
              Notes or other contact info (optional)
              <input
                maxLength={500}
                placeholder="Phone, website, or messaging handle"
                value={person.other || ''}
                onChange={e => update(person.id, { other: e.target.value || undefined })}
              />
            </label>

            {person.evidence && person.evidence.length > 0 && (
              <div className="contact-evidence-list">
                {person.evidence.map((source, i) => (
                  <blockquote key={i} className="contact-evidence-quote">
                    {onSource && (
                      <button type="button" className="text-button" onClick={() => onSource(source)}>
                        {source.locator || 'Page ' + source.page}
                      </button>
                    )}
                    <p>{source.text}</p>
                  </blockquote>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}
