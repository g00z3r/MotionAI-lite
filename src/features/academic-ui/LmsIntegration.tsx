import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { lmsLabels, lmsProviders, type IntegrationUpdate, type LmsConfirmation, type LmsPair, type LmsProvider, type LmsReview } from '../../../shared/integrations';
import { schoolDirectory, searchSchools, type SchoolEntry, type SchoolRegion } from '../../../shared/schoolDirectory';
import { services } from '../../api';
import type { EditorProps } from './Editors';
import { academicDeadlines, calendarDay } from '../../../shared/academicCalendar';
import type { StudentContext } from '../../../shared/types';
import { dateTime, longDate, monthDay } from './workspaceDates';
import { localParts } from '../../../shared/calendarTime';
import { importedCourseCode, parseCourseCode } from '../../../shared/courseIdentity';
import { motionDesktop, type DesktopCatalog } from './desktop';

const errorMessage = (failure: unknown) => failure instanceof Error
  ? failure.message.replace(/^[A-Z_]+:\s*/, '')
  : 'The LMS could not be imported.';

type Choice = LmsConfirmation['selections'][number];
const providerLogo: Record<LmsProvider, string> = {
  brightspace: '/providers/brightspace.png',
  canvas: '/providers/canvas.svg',
  blackboard: '/providers/blackboard.png',
  moodle: '/providers/moodle.svg'
};
const regionOrder: readonly SchoolRegion[] = ['Ontario', 'Canada', 'Great Lakes', 'United States'];

export function LmsIntegration({ editor, busy }: { editor: EditorProps; busy: boolean }) {
  const desktop = motionDesktop;
  const { s, save } = editor;
  const [schoolUrl, setSchoolUrl] = useState('');
  const [schoolName, setSchoolName] = useState('');
  const [schoolDropdownOpen, setSchoolDropdownOpen] = useState(false);
  const [activeSchoolIndex, setActiveSchoolIndex] = useState(0);
  const [selectedSchoolName, setSelectedSchoolName] = useState('');
  const schoolPickerRef = useRef<HTMLDivElement>(null);
  const [courseSearch, setCourseSearch] = useState('');
  const [openLink, setOpenLink] = useState<string>();
  const [changeSchoolLink, setChangeSchoolLink] = useState(false);
  const [pair, setPair] = useState<LmsPair>();
  const [review, setReview] = useState<LmsReview>();
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [stale, setStale] = useState(false);
  const [catalog, setCatalog] = useState<DesktopCatalog>();
  const [selectedCourses, setSelectedCourses] = useState<string[]>([]);
  const [includeMaterials, setIncludeMaterials] = useState(false);
  const [includeGrades, setIncludeGrades] = useState(false);
  const [watchCourses, setWatchCourses] = useState(false);
  const watches = useQuery({ queryKey:['lms-watches', s.semester.id], queryFn:() => services.listLmsWatches({}), refetchInterval:15_000 });

  useEffect(() => {
    const closeOutside = (event: MouseEvent) => {
      if (schoolPickerRef.current && !schoolPickerRef.current.contains(event.target as Node)) {
        setSchoolDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', closeOutside);
    return () => document.removeEventListener('mousedown', closeOutside);
  }, []);

  useEffect(() => {
    if (!desktop?.onCoursesDiscovered || !pair?.code) return;
    return desktop.onCoursesDiscovered(payload => {
      if (payload.code !== pair.code) return;
      setCatalog(payload.catalog);
      const defaults = payload.catalog.courses.filter(course => course.inTerm);
      const initial = defaults.length ? defaults : payload.catalog.courses.filter(course => course.upcoming);
      setSelectedCourses(initial.slice(0, 18).map(course => course.id));
      setNotice(`Signed in! Found ${payload.catalog.courses.length} course${payload.catalog.courses.length === 1 ? '' : 's'}.`);
    });
  }, [desktop, pair?.code]);

  function loadReview(value: LmsReview | null) {
    if (!value) return;
    setReview(value);
    setChoices(Object.fromEntries(value.courses.map(course => [course.id, {
      id: course.id, courseId: course.suggestedCourseId, code: course.code,
      items: course.items.filter(item => !item.saved && item.matches.length <= 1)
        .map(item => ({ id: item.id, matchId: item.matches[0]?.id }))
    }])));
    setNotice('');
    setStale(false);
  }

  useEffect(() => {
    if (!pair || review) return;
    let current = true;
    let loading = false;
    async function check() {
      if (loading || !current || !pair) return;
      if (Date.parse(pair.expiresAt) <= Date.now()) {
        setNotice('This import session expired. Start a new school import.');
        setPair(undefined);
        return;
      }
      loading = true;
      try {
        const result = await services.getLmsReview({ pairId: pair.id });
        if (current) loadReview(result);
      } catch (failure) {
        if (current) setNotice(errorMessage(failure));
      } finally { loading = false; }
    }
    const timer = window.setInterval(() => void check(), 2400);
    void check();
    return () => { current = false; window.clearInterval(timer); };
  }, [pair, review]);

  async function begin(provider: LmsProvider, link = '', label = '') {
    setNotice(''); setPending(true); setReview(undefined); setPair(undefined); setCatalog(undefined); setSelectedCourses([]); setIncludeMaterials(false); setIncludeGrades(false); setWatchCourses(false);
    setOpenLink(undefined); setSchoolUrl(link); setSelectedSchoolName(label); setChangeSchoolLink(!link); setCourseSearch(''); setSchoolDropdownOpen(false);
    try { setPair(await services.beginLmsImport({ provider })); }
    catch (failure) { setNotice(errorMessage(failure)); }
    finally { setPending(false); }
  }

  function pickSchool(item: SchoolEntry) {
    setSchoolName(item.name);
    setSchoolDropdownOpen(false);
    void begin(item.provider, item.signIn, item.name);
  }

  async function refresh(id = review?.pairId ?? pair?.id) {
    if (!id) return;
    setPending(true);
    try { loadReview(await services.getLmsReview({ pairId: id })); }
    catch (failure) { setNotice(errorMessage(failure)); }
    finally { setPending(false); }
  }

  const schoolLink = (() => {
    try {
      const url = new URL(schoolUrl.trim());
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
    } catch { return undefined; }
  })();
  const input = Object.values(choices);
  const invalid = input.some(choice => !choice.courseId && !parseCourseCode(choice.code));
  const expired = review?.sourceRevision !== s.revision || stale;
  const matchingSchools = useMemo(() => searchSchools(schoolName), [schoolName]);
  const visibleSchools = matchingSchools.slice(0, 80);
  const groupedSchools = useMemo(() => regionOrder
    .map(region => ({ region, items: visibleSchools.filter(item => item.region === region) }))
    .filter(group => group.items.length > 0), [visibleSchools]);
  const matchingCourses = (catalog?.courses ?? []).filter(item =>
    (item.name + ' ' + (item.code ?? '') + ' ' + (item.term ?? '')).toLowerCase().includes(courseSearch.trim().toLowerCase()));
  const currentCourses = matchingCourses.filter(item => item.inTerm);
  const upcomingCourses = matchingCourses.filter(item => !item.inTerm && !!item.upcoming);
  const otherCourses = matchingCourses.filter(item => !item.inTerm && !item.upcoming);
  const recentCourses = !currentCourses.length && !upcomingCourses.length && !courseSearch.trim()
    ? otherCourses.filter(item => item.recentActivity && !item.otherTerm).slice(0, 6) : [];
  const recentIds = new Set(recentCourses.map(course => course.id));
  const pastCourses = otherCourses.filter(course => !recentIds.has(course.id));

  function courseChoice(course: DesktopCatalog['courses'][number]) {
    return <label className="planning-toggle-card" key={course.id}>
      <input type="checkbox" checked={selectedCourses.includes(course.id)}
        disabled={selectedCourses.length >= 18 && !selectedCourses.includes(course.id)} onChange={event =>
          setSelectedCourses(previous => event.target.checked ? [...previous, course.id] : previous.filter(id => id !== course.id))}/>
      <span>{course.name}<small>{course.inTerm ? course.term || 'Dates overlap this semester'
        : course.upcoming ? (course.term ? `${course.term} · Upcoming` : 'Upcoming semester')
        : course.otherTerm ? course.term || 'Past or other term' : course.recentActivity ? 'Recently active · check the term'
        : course.term || 'Check the term'}</small></span>
    </label>;
  }

  async function openSchool() {
    if (!desktop || !schoolLink) return;
    setPending(true); setNotice(''); setCatalog(undefined);
    try {
      await desktop.openSchool(schoolLink, pair?.code);
      setOpenLink(schoolLink);
    } catch (error) { setNotice(errorMessage(error)); }
    finally { setPending(false); }
  }

  function update(courseId: string, patch: Partial<Choice>) {
    setChoices(previous => ({ ...previous, [courseId]: { ...previous[courseId], ...patch } }));
  }

  async function apply() {
    if (!review || expired || invalid || !input.length) return;
    let result: Awaited<ReturnType<typeof services.confirmLmsImport>> | undefined;
    setNotice(''); setPending(true);
    try {
      await save(async () => {
        result = await services.confirmLmsImport({ pairId: review.pairId, sourceRevision: review.sourceRevision, selections: input });
      }, () => `${result?.courses ?? 0} courses, ${result?.assignments ?? 0} assignments and ${result?.announcements ?? 0} updates saved.`);
      setPair(undefined); setReview(undefined); setChoices({});
      await watches.refetch();
    } catch (failure) {
      setNotice(errorMessage(failure));
      if (failure instanceof Error && failure.message.startsWith('STALE')) setStale(true);
    } finally { setPending(false); }
  }

  const updateCount = watches.data?.filter(watch => watch.reviewId).length ?? 0;
  return <section className="workspace-section school-connections" aria-label="Learning platforms">
    <div className="section-heading"><h2>Learning platforms</h2>{updateCount > 0 && <small>{updateCount} ready to review</small>}</div>
    <div className="disclosure-body calendar-integration">
      {!motionDesktop && <p>Open Motion.exe to import from a signed-in school account.</p>}
      {desktop && <div className="edit-form school-combobox" ref={schoolPickerRef}>
        <label htmlFor="school-search-input">Find your school <small className="quiet">({schoolDirectory.length} Canadian &amp; US schools)</small></label>
        <div className="school-combobox-control">
          <input
            id="school-search-input"
            type="search"
            aria-label="Find your school"
            aria-expanded={schoolDropdownOpen}
            aria-controls="school-dropdown-list"
            autoComplete="off"
            value={schoolName}
            disabled={pending || busy}
            placeholder="Search by school, abbreviation, city, or province/state…"
            onFocus={() => setSchoolDropdownOpen(true)}
            onChange={event => {
              setSchoolName(event.target.value);
              setActiveSchoolIndex(0);
              setSchoolDropdownOpen(true);
            }}
            onKeyDown={event => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setSchoolDropdownOpen(true);
                setActiveSchoolIndex(i => Math.min(Math.max(0, visibleSchools.length - 1), i + 1));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActiveSchoolIndex(i => Math.max(0, i - 1));
              } else if (event.key === 'Enter' && schoolDropdownOpen && visibleSchools[activeSchoolIndex]) {
                event.preventDefault();
                pickSchool(visibleSchools[activeSchoolIndex]);
              } else if (event.key === 'Escape') {
                setSchoolDropdownOpen(false);
              }
            }}
          />
          <button
            type="button"
            className="secondary school-dropdown-toggle"
            aria-label={schoolDropdownOpen ? 'Hide school list' : 'Browse all schools'}
            aria-expanded={schoolDropdownOpen}
            disabled={pending || busy}
            onClick={() => setSchoolDropdownOpen(open => !open)}
          >
            <span className="disclosure-chevron" aria-hidden="true"/>
          </button>
        </div>
        {schoolDropdownOpen && <div id="school-dropdown-list" className="school-dropdown" role="region" aria-label="Schools">
          {groupedSchools.length > 0 ? <>
            <div className="school-dropdown-meta">
              <span>{matchingSchools.length} matching school{matchingSchools.length === 1 ? '' : 's'}{matchingSchools.length > visibleSchools.length ? ` (showing top ${visibleSchools.length})` : ''}</span>
            </div>
            {groupedSchools.map(group => <div className="school-dropdown-group" key={group.region}>
              <div className="school-dropdown-heading">{group.region}</div>
              {group.items.map(item => {
                const flatIdx = visibleSchools.indexOf(item);
                const isSelected = selectedSchoolName === item.name;
                return <button
                  type="button"
                  key={item.name + ':' + item.signIn}
                  aria-label={item.name}
                  className={'school-dropdown-option' + (flatIdx === activeSchoolIndex ? ' is-active' : '') + (isSelected ? ' is-selected' : '')}
                  disabled={pending || busy}
                  onMouseEnter={() => setActiveSchoolIndex(flatIdx)}
                  onClick={() => pickSchool(item)}
                >
                  <span className="school-option-main">
                    <strong>{item.name}</strong>
                    <small>{item.location} · {new URL(item.signIn).hostname}</small>
                  </span>
                  <span className="school-option-provider">{lmsLabels[item.provider]}</span>
                </button>;
              })}
            </div>)}
          </> : <p className="school-dropdown-empty">No matching school found. Use “Use my school’s sign-in link” below to paste your school’s LMS URL.</p>}
        </div>}
      </div>}
      <details className="workspace-disclosure">
        <summary>Use my school’s sign-in link</summary>
        <div className="school-provider-grid disclosure-body">
        {lmsProviders.map(provider => <button type="button" key={provider} className="secondary school-provider"
          disabled={pending || busy || !motionDesktop} onClick={() => void begin(provider)}>
          <span className="school-provider-logo"><img src={providerLogo[provider]} alt=""/></span>
          <span className="inline-navigation">
            Connect {lmsLabels[provider]} <span className="disclosure-chevron" aria-hidden="true"/>
          </span>
        </button>)}
        </div>
      </details>
      {desktop && pair && !review && <div className="connection-section edit-form">
        <h2>Connect {selectedSchoolName ? `${selectedSchoolName} (${lmsLabels[pair.provider]})` : lmsLabels[pair.provider]}</h2>
        {changeSchoolLink ? <label>School sign-in link <input type="url" value={schoolUrl} placeholder="https://your-school.example"
          onChange={event => { setSchoolUrl(event.target.value); setCatalog(undefined); setSelectedCourses([]); }}/></label>
          : <div className="form-actions"><span>{schoolUrl}</span>
            <button type="button" className="text-button" onClick={() => setChangeSchoolLink(true)}>Edit link</button></div>}
        {!catalog && <p>{openLink === schoolLink && schoolLink
          ? 'Finish signing in in the school window — Motion will detect your courses automatically once you land on your LMS home page.'
          : 'Open your school’s sign-in page to continue.'}</p>}
        {!catalog && <div className="form-actions">
          {openLink !== schoolLink || !schoolLink
            ? <button type="button" disabled={busy || pending || !schoolLink} onClick={() => void openSchool()}>Open school window</button>
            : <><button type="button" disabled={busy || pending} onClick={async () => {
            setPending(true); setNotice(''); setCatalog(undefined);
            try {
              const result = await desktop.findCourses(pair.code);
              setCatalog(result);
              const defaults = result.courses.filter(course => course.inTerm);
              const initial = defaults.length ? defaults : result.courses.filter(course => course.upcoming);
              setSelectedCourses(initial.slice(0, 18).map(course => course.id));
            } catch (error) {
              setNotice(errorMessage(error));
            }
            finally { setPending(false); }
          }}>{pending ? 'Finding courses…' : 'Find courses'}</button>
          <button type="button" className="secondary" disabled={busy || pending} onClick={() => void openSchool()}>Reopen school window</button></>}
        </div>}
        {catalog && <fieldset className="edit-form" disabled={busy || pending}>
          <legend>Courses from {new URL(catalog.origin).hostname}</legend>
          {catalog.notice && <p>{catalog.notice}</p>}
          <label>Find a course<input type="search" value={courseSearch} onChange={event => setCourseSearch(event.target.value)}/></label>
          {currentCourses.length > 0 && <><h3>{s.semester.label}</h3>{currentCourses.map(courseChoice)}</>}
          {upcomingCourses.length > 0 && <>
            <div className="section-heading">
              <h3>Upcoming courses</h3>
              <button type="button" className="text-button" onClick={() => setSelectedCourses(previous => {
                const combined = [...new Set([...previous, ...upcomingCourses.map(c => c.id)])];
                return combined.slice(0, 18);
              })}>Select upcoming</button>
            </div>
            {upcomingCourses.map(courseChoice)}
          </>}
          {recentCourses.length > 0 && <><h3>Recently active · check the term</h3>{recentCourses.map(courseChoice)}</>}
          {pastCourses.length > 0 && (courseSearch.trim() ? pastCourses.map(courseChoice)
            : <details className="workspace-disclosure"><summary>{currentCourses.length || upcomingCourses.length || recentCourses.length ? 'Past & other courses' : 'Browse courses and check their terms'} · {pastCourses.length}</summary>
              {pastCourses.map(courseChoice)}</details>)}
          {!matchingCourses.length && <p>No courses match your search.</p>}
          <small>{selectedCourses.length} selected · up to 18 per import</small>
          {!catalog.canWatch && <small>Run another school import when you want to check for changes.</small>}
          <details className="workspace-disclosure">
            <summary>Import options</summary>
            <label className="planning-toggle-card"><input type="checkbox" checked={includeMaterials}
              onChange={event => setIncludeMaterials(event.target.checked)}/> Include material links</label>
            {pair.provider === 'brightspace' && <label className="planning-toggle-card"><input type="checkbox" checked={includeGrades}
              onChange={event => setIncludeGrades(event.target.checked)}/> Include my grades</label>}
            {catalog.canWatch && <label className="planning-toggle-card"><input type="checkbox" checked={watchCourses}
              onChange={event => setWatchCourses(event.target.checked)}/>
              <span>Check for updates while Motion is open<small>Checks these courses about every 15 minutes and puts new items in review. Requires an active school sign-in.</small></span>
            </label>}
          </details>
          <button type="button" disabled={!selectedCourses.length || selectedCourses.length > 18} onClick={async () => {
            setPending(true); setNotice('');
            try {
              await desktop.scanCourses(selectedCourses, includeMaterials, includeGrades, !!catalog.canWatch && watchCourses);
              loadReview(await services.getLmsReview({ pairId: pair.id }));
            } catch (error) { setNotice(errorMessage(error)); }
            finally { setPending(false); }
          }}>Review selected courses</button>
        </fieldset>}
      </div>}
      {notice && <p role="status">{notice}</p>}
      {watches.data?.map(watch => <section className="connection-section edit-form" key={watch.id}>
        <h3>{lmsLabels[watch.provider]} · {new URL(watch.origin).hostname}</h3>
        <small>{watch.paused ? 'Paused' : watch.issue === 'different-account' ? 'Sign in with the original school account'
          : watch.issue === 'sign-in' ? 'School sign-in expired' : watch.issue === 'unavailable' ? 'Some courses are temporarily unavailable'
          : watch.reviewId ? 'Changes ready to review' : watch.checked ? 'Up to date' : 'Waiting for first check'}
          {watch.checked && ` · Last successful check ${dateTime(watch.checked, s.profile.timezone)}`}</small>
        <div className="form-actions">
          {desktop && !watch.paused && (watch.issue === 'sign-in' || watch.issue === 'different-account') &&
            <button type="button" disabled={busy || pending} onClick={async () => {
              try {
                await desktop.openSchool(watch.origin);
                setNotice('Sign in with the original school account, then return here and choose Sync now.');
              } catch (error) { setNotice(errorMessage(error)); }
            }}>Sign in again</button>}
          <button type="button" className="secondary" disabled={busy || pending || watch.paused} onClick={async () => {
            setPending(true);
            try {
              await services.updateLmsWatch({ id: watch.id, action: 'refresh' });
              if (desktop?.checkSchoolConnections) {
                await desktop.checkSchoolConnections();
                await watches.refetch();
              } else setNotice('Sync requested. Keep the connected school session signed in.');
            } catch (error) { setNotice(errorMessage(error)); }
            finally { setPending(false); }
          }}>Sync now</button>
          {watch.reviewId && <button type="button" className="secondary" disabled={busy || pending} onClick={() => {
            setPair(undefined); void refresh(watch.reviewId);
          }}>Review new changes</button>}
          {(['pause', 'disconnect'] as const).map(action => {
            const requested = action === 'pause' && watch.paused ? 'resume' : action;
            return <button key={action} type="button" className="text-button" disabled={busy || pending} onClick={async () => {
              setPending(true);
              try { await services.updateLmsWatch({ id: watch.id, action: requested }); await watches.refetch(); }
              catch (error) { setNotice(errorMessage(error)); }
              finally { setPending(false); }
            }}>{requested === 'pause' ? 'Pause' : requested === 'resume' ? 'Resume' : 'Disconnect'}</button>;
          })}
        </div>
      </section>)}
      {review && <section className="workspace-section" aria-label="LMS import review">
        <h2>Review {lmsLabels[review.provider]} courses</h2>
        {review.warnings.map(warning => <p key={warning}>{warning}</p>)}
        {expired && <div className="form-actions">
          <p>The semester changed since this review.</p>
          <button type="button" className="secondary" disabled={pending} onClick={() => void refresh()}>Refresh review</button>
        </div>}
        {review.courses.map(course => {
          const choice = choices[course.id];
          return <details className="workspace-disclosure" key={course.id}>
            <summary>{course.code || course.name} <small>{choice ? `${choice.items.length} selected` : 'Skipped'}</small></summary>
            <div className="edit-form disclosure-body">
              <label className="planning-toggle-card">
                <input type="checkbox" checked={!!choice} onChange={event => {
                  if (event.target.checked) update(course.id, { id: course.id, code: course.code, courseId: course.suggestedCourseId, items: [] });
                  else setChoices(previous => {
                    const next = { ...previous };
                    delete next[course.id];
                    return next;
                  });
                }}/>
                <span>Include course</span>
              </label>
              {choice && <>
                <label>Save to
                  <select disabled={course.alreadyLinked} value={choice.courseId ?? ''} onChange={event => {
                    update(course.id, { courseId: event.target.value || undefined, items: [] });
                  }}>
                    <option value="">New course</option>
                    {s.courses.map(row => <option key={row.id} value={row.id}>{importedCourseCode(row.code, row.name) ?? row.code} · {row.name}</option>)}
                  </select>
                </label>
                {!choice.courseId && <label>Course code<input maxLength={30} required value={choice.code ?? ''}
                  onChange={event => update(course.id, { code: event.target.value })}/></label>}
                {!course.items.length && <p>No items were found for this semester.</p>}
                <ul className="calendar-import-events">
            {course.items.map(item => {
                    const selected = choice.items.find(row => row.id === item.id);
                    return <li key={item.id}>
                      <label className="planning-toggle-card">
                        <input type="checkbox" checked={!!selected} disabled={item.saved} onChange={event => update(course.id, {
                          items: event.target.checked
                            ? [...choice.items, { id: item.id, matchId: item.matches.length === 1 ? item.matches[0].id : undefined }]
                            : choice.items.filter(row => row.id !== item.id)
                        })}/>
                        <span><strong>{item.title}</strong><small>
                          {item.kind === 'assignment' ? item.dueDate ? longDate(item.dueDate) : 'Due date not posted'
                            : item.kind === 'syllabus' ? 'Syllabus candidate' : item.kind === 'material' ? 'Course material link' : item.kind === 'grade' ? 'Grade and feedback' : 'Announcement'}
                          {item.saved ? ' · Saved' : item.matches.length ? ' · Saved assessment found' : ''}
                        </small></span>
                      </label>
                      {item.link && <a href={item.link} target="_blank" rel="noopener noreferrer">View at school</a>}
                      {selected && item.matches.length > 0 && <>
                        <label>Match assessment
                          <select value={selected.matchId ?? ''} onChange={event => update(course.id, {
                            items: choice.items.map(row => row.id === item.id ? { ...row, matchId: event.target.value || undefined } : row)
                          })}>
                            <option value="">Choose saved assessment</option>
                            {item.matches.map(match => <option key={match.id} value={match.id}>{match.title} · {match.dueDate ? longDate(match.dueDate) : 'No due date'}</option>)}
                          </select>
                        </label>
                        {item.dueDate && item.matches.find(match => match.id === selected.matchId)?.dueDate !== item.dueDate &&
                          <label className="planning-toggle-card">
                            <input type="checkbox" checked={!!selected.changeDate} onChange={event => update(course.id, {
                              items: choice.items.map(row => row.id === item.id ? { ...row, changeDate: event.target.checked } : row)
                            })}/>
                            <span>Change the saved due date to {longDate(item.dueDate)}</span>
                          </label>}
                      </>}
                    </li>;
                  })}
                </ul>
              </>}
            </div>
          </details>;
        })}
        {invalid && <p>Enter a course code for each selected new course.</p>}
        <button type="button" disabled={pending || busy || expired || invalid || !input.length} onClick={() => void apply()}>
          Save selected courses and updates
        </button>
      </section>}
    </div>
  </section>;
}

function announcementAssessment(s: StudentContext, item: IntegrationUpdate) {
  if (item.kind !== 'announcement' || !item.courseId || !/\b(?:due|deadline|extension|reschedul)\w*\b/i.test(item.title + ' ' + (item.excerpt ?? ''))) return;
  const phrase = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const words = ' ' + phrase(item.title + ' ' + (item.excerpt ?? '')) + ' ';
  const matches = academicDeadlines(s).filter(assessment => {
    if (assessment.courseId !== item.courseId || assessment.gradePercent !== null) return false;
    const name = phrase(assessment.title);
    return name.length >= 5 && words.includes(' ' + name + ' ');
  });
  return matches.length === 1 ? matches[0] : undefined;
}

export function ClassUpdates({ s, compact = false, onAll, openAssessment }: {
  s: StudentContext; compact?: boolean; onAll?: () => void; openAssessment?: (courseId: string, assessmentId: string) => void;
}) {
  const items = s.integrationUpdates ?? [];
  if (!items.length) return null;
  const recent = [...items].sort((a, b) => (b.postedAt ?? '').localeCompare(a.postedAt ?? ''));
  const dateLimit = calendarDay(s.today, -13);
  const priority = (item: IntegrationUpdate) => item.kind === 'announcement' || item.kind === 'assignment' ||
    (item.kind === 'material' && item.assessmentId) ? 0 : item.kind === 'grade' ? 2 : 1;
  const updates = (compact ? recent.filter(item => !item.postedAt || item.postedAt.slice(0, 10) >= dateLimit).slice(0, 20) : recent.slice(0, 80))
    .sort((a, b) => priority(a) - priority(b));
  if (!updates.length) return null;
  return <section className="workspace-section course-updates">
    <div className="section-heading"><h2>Updates</h2>{compact && onAll && <button className="text-button" onClick={onAll}>See all updates</button>}</div>
    <ul className="course-update-list">
      {(compact ? [...updates.filter(item => item.kind !== 'grade').slice(0, 4), ...updates.filter(item => item.kind === 'grade').slice(0, 2)] : updates).map(item => {
        const related = announcementAssessment(s, item);
        const course = s.courses.find(row => row.id === item.courseId);
        return <li className="session" key={item.id}>
          <div><strong>{item.title}</strong>
            <p>{[course && (importedCourseCode(course.code, course.name) ?? course.code), item.kind === 'material' ? 'Course material' :
              item.kind === 'syllabus' ? 'Syllabus candidate' : item.kind === 'assignment' ? 'Assignment' :
              item.kind === 'email' ? 'Class email' : item.kind === 'grade' ? 'Grade and feedback' : 'Announcement',
              item.postedAt ? monthDay(localParts(Date.parse(item.postedAt), s.profile.timezone).date) : undefined].filter(Boolean).join(' · ')}</p>
            {item.excerpt && <p>{item.excerpt.replace(/^Due (\d{4}-\d{2}-\d{2})$/, (_, date) => 'Due ' + longDate(date))}</p>}
            {item.dueDate && <p>Source due date · {monthDay(item.dueDate)}</p>}
            {related && <p>Check against {related.title} · Motion deadline {monthDay(related.dueDate)}</p>}
          </div>
          <div className="form-actions">
            {item.link && <a href={item.link} target="_blank" rel="noopener noreferrer">Open source</a>}
            {related && openAssessment && <button className="secondary" onClick={() => openAssessment(related.courseId, related.id)}>Review deadline</button>}
            {item.assessmentId && item.courseId && openAssessment && item.kind === 'material' &&
              <button className="text-button" onClick={() => openAssessment(item.courseId!, item.assessmentId!)}>Open reading</button>}
          </div>
        </li>;
      })}
    </ul>
  </section>;
}
