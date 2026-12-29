(() => {
  const origin = location.origin;
  const safe = (value, maximum = 200) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, maximum);
  const list = value => Array.isArray(value) ? value : value?.Items ?? value?.Objects ?? [];
  const key = value => safe(value, 200);
  const text = html => safe(new DOMParser().parseFromString(String(html ?? ''), 'text/html').body.textContent, 500);
  const parseTime = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(value)) return;
    const time = Date.parse(value);
    return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
  };
  const schoolLink = path => {
    try {
      const url = new URL(path, origin);
      return url.origin === origin && !url.username && !url.password ? url : undefined;
    } catch { return undefined; }
  };
  const courseCode = label => {
    const match = safe(label, 100).match(/^([A-Z][A-Z& ]{1,22}?)[ _*-]*(\d[A-Z0-9]{2,6})(?=$|[ _:/–—-])/i);
    return match ? match[1].trim().toUpperCase() + ' ' + match[2].toUpperCase() : undefined;
  };
  const formats = new Map();
  function localDay(time, session) {
    if (!formats.has(session.timezone)) formats.set(session.timezone, new Intl.DateTimeFormat('en-CA',
      { timeZone: session.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }));
    return formats.get(session.timezone).format(new Date(time));
  }
  const addDaysIso = (isoDate, deltaDays) => {
    const ms = Date.parse(isoDate + 'T00:00:00Z');
    return Number.isFinite(ms) ? new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10) : isoDate;
  };
  const parseTermPeriod = value => {
    const textValue = safe(value).toLowerCase();
    const yearMatch = textValue.match(/\b(20\d{2})\b/);
    if (!yearMatch) return undefined;
    const year = Number(yearMatch[1]);
    if (/\bwinter\b/.test(textValue)) return { start: `${year}-01-01`, end: `${year}-04-30` };
    if (/\bspring\b/.test(textValue)) return { start: `${year}-05-01`, end: `${year}-06-30` };
    if (/\bsummer\b/.test(textValue)) return { start: `${year}-05-01`, end: `${year}-08-31` };
    if (/\bfall|autumn\b/.test(textValue)) return { start: `${year}-09-01`, end: `${year}-12-31` };
    return undefined;
  };
  const isCurrent = (source, session) => {
    const today = session.today || localDay(Date.now(), session);
    const from = source.start ? localDay(source.start, session) : undefined;
    const to = source.end ? localDay(source.end, session) : undefined;
    const termName = value => safe(value).toLowerCase().replace(/summer\s*\/\s*spring|spring\s*\/\s*summer/g, 'summer')
      .replace(/[^a-z0-9]+/g, ' ').trim();
    const exactTerm = !!(source.term && termName(session.semester) === termName(source.term));
    const activity = (source.activity ?? source.created) && localDay(source.activity ?? source.created, session);
    const termSpan = parseTermPeriod(source.term);
    const effectiveStart = from ?? termSpan?.start;
    const effectiveEnd = to ?? termSpan?.end;
    const inTerm = exactTerm || (!!from && !!to && from <= session.end && to >= session.start) ||
      (!from && !to && !!termSpan && termSpan.start <= session.end && termSpan.end >= session.start);
    const upcomingHorizon = addDaysIso(today > session.end ? today : session.end, 150);
    const notEnded = !effectiveEnd || effectiveEnd >= today;
    const startsSoon = !!effectiveStart && effectiveStart > today && effectiveStart <= upcomingHorizon;
    const nextTermStart = !!effectiveStart && effectiveStart > session.end && effectiveStart <= upcomingHorizon;
    const upcoming = !inTerm && notEnded && (startsSoon || nextTermStart);
    const otherTerm = !upcoming && ((!!from && from > session.end) || (!!to && to < session.start) ||
      (!from && !to && !!termSpan && (termSpan.end < session.start || termSpan.start > session.end)));
    return {
      inTerm,
      upcoming,
      otherTerm,
      recentActivity: !!activity && activity >= session.recent && activity <= session.end
    };
  };

  async function request(path, kind) {
    const url = schoolLink(path);
    if (!url) throw new Error('The school page tried to redirect outside this LMS.');
    const response = await fetch(url, {
      credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(7000),
      headers: { Accept: kind === 'html' ? 'text/html' : 'application/json' }
    });
    if (!response.ok) throw new Error('This course or API is unavailable in this session.');
    if (kind === 'html') return new DOMParser().parseFromString(await response.text(), 'text/html');
    const payload = await response.json();
    const next = response.headers.get('Link')?.match(/<([^>]+)>;\s*rel="next"/i)?.[1];
    return { payload, next };
  }

  async function pages(path, maximum = 4) {
    const rows = [];
    let next = path;
    for (let index = 0; next && index < maximum; index++) {
      const response = await request(next, 'json');
      if (!Array.isArray(response.payload) && !Array.isArray(response.payload?.Items) && !Array.isArray(response.payload?.Objects)) {
        throw new Error('The LMS API returned an unexpected response.');
      }
      rows.push(...list(response.payload));
      const bookmark = response.payload?.PagingInfo?.HasMoreItems && response.payload.PagingInfo.Bookmark;
      const cursor = bookmark && schoolLink(next);
      if (cursor) cursor.searchParams.set('bookmark', bookmark);
      next = response.next || cursor?.href;
    }
    return { rows, more: !!next };
  }

  async function canvasCourses() {
    const [{ rows, more }, profile] = await Promise.all([
      pages('/api/v1/courses?enrollment_state=active&state[]=available&include[]=term&per_page=50'),
      request('/api/v1/users/self/profile', 'json').catch(() => undefined)
    ]);
    return {
      account: key(profile?.payload?.id),
      courses: rows.filter(row => row.id && row.name).map(row => ({
        id: key(row.id), code: safe(row.course_code, 100), name: safe(row.name), url: '/courses/' + encodeURIComponent(row.id),
        start: parseTime(row.start_at ?? row.term?.start_at), end: parseTime(row.end_at ?? row.term?.end_at), term: safe(row.term?.name),
        activity: parseTime(row.last_activity_at), created: parseTime(row.created_at)
      })),
      notice: more ? 'Showing the first pages of active courses. Open a course directly if it is missing.' : ''
    };
  }

  async function brightspaceCourses() {
    const versionInfo = await request('/d2l/api/versions/', 'json');
    const products = versionInfo.payload;
    const version = code => {
      const product = Array.isArray(products) ? products.find(row => String(row.ProductCode).toLowerCase() === code) : products?.[code];
      const value = String(product?.LatestVersion ?? (typeof product === 'string' ? product : '')).trim();
      if (typeof value !== 'string' || !/^\d{1,2}\.\d{1,3}$/.test(value)) throw new Error('This Brightspace site did not report a supported API version.');
      return value;
    };
    const lp = version('lp');
    const le = version('le');
    const [{ rows, more }, profile] = await Promise.all([
      pages(`/d2l/api/lp/${lp}/enrollments/myenrollments/?orgUnitTypeId=3&canAccess=true`),
      request(`/d2l/api/lp/${lp}/users/whoami`, 'json').catch(() => undefined)
    ]);
    return {
      le, account: key(profile?.payload?.Identifier), notice: more ? 'Showing the first pages of enrolled courses.' : '',
      courses: rows.filter(row => row.OrgUnit?.Id && row.OrgUnit.Name).map(row => {
        const unit = row.OrgUnit;
        return { id: key(unit.Id), code: courseCode(unit.Code) ?? courseCode(unit.Name), name: safe(unit.Name), url: '/d2l/home/' + encodeURIComponent(unit.Id),
          start: parseTime(row.Access?.StartDate), end: parseTime(row.Access?.EndDate), term: safe(unit.Semester?.Name) };
      })
    };
  }

  function courseExternalId(url, provider) {
    if (provider === 'canvas') return url.pathname.match(/^\/courses\/(\d+)/)?.[1];
    if (provider === 'brightspace') return url.pathname.match(/^\/d2l\/home\/(\d+)/)?.[1];
    if (provider === 'moodle' && /\/course\/view\.php$/.test(url.pathname)) return url.searchParams.get('id');
    if (provider === 'blackboard') return url.pathname.match(/\/ultra\/courses\/(_\d+_\d+)/)?.[1] ?? url.searchParams.get('course_id');
  }

  function visibleCourses(provider) {
    const courses = new Map();
    for (const anchor of document.querySelectorAll('a[href]')) {
      const url = schoolLink(anchor.href);
      const id = url && courseExternalId(url, provider);
      const name = safe(anchor.textContent);
      if (id && name && !courses.has(id)) courses.set(id, { id, name, code: courseCode(name), url: url.href });
    }
    const current = new URL(location.href);
    const currentId = courseExternalId(current, provider);
    if (currentId && !courses.has(currentId)) {
      const name = safe(document.querySelector('main h1, [role=main] h1, h1')?.textContent || document.title);
      if (name) courses.set(currentId, { id: currentId, name, code: courseCode(name), url: current.href });
    }
    return [...courses.values()];
  }

  function formatItem(row, session) {
    const dueAt = parseTime(row.dueAt);
    const postedAt = parseTime(row.postedAt);
    const dueDay = dueAt && localDay(dueAt, session);
    const postDay = postedAt && localDay(postedAt, session);
    if (dueDay && (dueDay < session.start || dueDay > session.end)) return;
    if (['announcement', 'grade'].includes(row.kind) && (!postDay || postDay < session.recent || postDay > session.end)) return;
    const id = key(row.id);
    const title = safe(row.title);
    const link = row.link && schoolLink(row.link)?.href;
    return id && title ? { id: (row.kind + ':' + id).slice(0, 200), title, kind: row.kind, ...(link && link.length <= 1800 ? { link } : {}),
      ...(dueAt ? { dueAt } : {}), ...(postedAt ? { postedAt } : {}), ...(row.excerpt ? { excerpt: text(row.excerpt) } : {}) } : undefined;
  }

  async function canvasItems(course, session) {
    const id = encodeURIComponent(course.id);
    const start = encodeURIComponent(session.recent + 'T00:00:00Z');
    const end = encodeURIComponent(session.end + 'T23:59:59Z');
    const requests = [
      pages(`/api/v1/courses/${id}/assignments?per_page=50`),
      pages(`/api/v1/announcements?context_codes[]=course_${id}&start_date=${start}&end_date=${end}&per_page=50`)
    ];
    const [assignments, announcements] = await Promise.allSettled(requests);
    const rows = [
      ...(assignments.status === 'fulfilled' ? assignments.value.rows.filter(item => item.published !== false)
        .map(item => ({ id: item.id, title: item.name, dueAt: item.due_at, link: item.html_url, kind: 'assignment' })) : []),
      ...(announcements.status === 'fulfilled' ? announcements.value.rows.map(item => ({
        id: item.id, title: item.title, postedAt: item.posted_at, link: item.html_url, excerpt: item.message, kind: 'announcement'
      })) : [])
    ];
    return { rows, incomplete: [assignments, announcements].some(result => result.status === 'rejected' || result.value.more) };
  }

  async function brightspaceItems(course, session, version) {
    if (!version) return { rows: visibleItems(document, course, session.provider), incomplete: true };
    const id = encodeURIComponent(course.id);
    const base = `/d2l/api/le/${version}/${id}`;
    const [assignments, announcements] = await Promise.allSettled([pages(base + '/dropbox/folders/'), pages(base + '/news/')]);
    const news = announcements.status === 'fulfilled'
      ? announcements.value.rows.filter(item => !item.IsHidden && item.IsPublished !== false) : [];
    const rows = [
      ...(assignments.status === 'fulfilled' ? assignments.value.rows.filter(item => !item.IsHidden)
        .map(item => ({ id: item.Id, title: item.Name, dueAt: item.DueDate, kind: 'assignment',
          link: `/d2l/lms/dropbox/user/folders_list.d2l?ou=${id}` })) : []),
      ...news.map(item => ({ id: item.Id, title: item.Title, postedAt: item.StartDate ?? item.LastModifiedDate,
        excerpt: item.Body?.Text ?? item.Body?.Html, kind: 'announcement', link: `/d2l/lms/news/main.d2l?ou=${id}` }))
    ];
    return { rows, news, incomplete: [assignments, announcements].some(result => result.status === 'rejected' || result.value.more) };
  }

  async function brightspaceOwnGrades(course, version) {
    const id = encodeURIComponent(course.id);
    const { payload } = await request(`/d2l/api/le/${version}/${id}/grades/values/myGradeValues/`, 'json');
    return list(payload).flatMap(item => {
      const value = item.DisplayedGrade?.trim();
      const feedback = text(item.Comments?.Text ?? item.Comments?.Html ?? '');
      if (!item.GradeObjectIdentifier || !item.GradeObjectName || !item.LastModified ||
          ((!value || /^(?:[-–—]+|not graded)$/i.test(value)) && !feedback)) return [];
      if (item.PointsNumerator === null && !feedback) return [];
      return [{ id: item.GradeObjectIdentifier, title: item.GradeObjectName, kind: 'grade',
        postedAt: item.ReleasedDate || item.LastModified, link: `/d2l/lms/grades/my_grades/main.d2l?ou=${id}`,
        excerpt: [value, feedback].filter(Boolean).join(' · ') }];
    });
  }

  function visibleItems(doc, course, provider) {
    const rows = new Map();
    for (const anchor of doc.querySelectorAll('main a[href], [role=main] a[href], #region-main a[href]')) {
      const url = schoolLink(anchor.getAttribute('href'));
      if (!url) continue;
      const courseId = courseExternalId(url, provider);
      if (courseId && courseId !== course.id) continue;
      const path = url.pathname;
      const moodleAssignment = /\/mod\/(assign|quiz)\/view\.php$/.test(path);
      const moodleAnnouncement = /\/mod\/forum\/discuss\.php$/.test(path) && !!anchor.closest('[data-forum-type=news], [data-type=announcement]');
      const blackboardAssignment = /\/(?:assessment|assessments|assignment|assignments)\//.test(path) && provider === 'blackboard';
      const blackboardAnnouncement = /\/announcement[s]?\//.test(path) && provider === 'blackboard';
      const brightspaceAssignment = /\/d2l\/lms\/dropbox\/user\/folder_submit_files\.d2l$/.test(path) && provider === 'brightspace';
      const announcement = moodleAnnouncement || blackboardAnnouncement;
      if (!announcement && !moodleAssignment && !blackboardAssignment && !brightspaceAssignment) continue;
      const row = anchor.closest('[data-activity-id], [data-region=activity-item], [data-content-id], [data-announcement-id], li');
      const dueAt = row?.querySelector('[data-due-date]')?.getAttribute('data-due-date') ??
        row?.querySelector('time[data-date-type=due], [data-region=due-date] time')?.getAttribute('datetime');
      const postedAt = row?.querySelector('time[datetime]')?.getAttribute('datetime');
      rows.set(url.href, { id: key(url.searchParams.get('id') ?? path.split('/').filter(Boolean).at(-1)),
        title: anchor.textContent, kind: announcement ? 'announcement' : 'assignment', dueAt, postedAt, link: url.href });
    }
    return [...rows.values()];
  }

  const outlineWords = /\b(?:syllabus|syllabi|course[ -]+outline)\b/i;
  const introductoryWords = /\b(?:week\s*(?:0|0?1)\b|welcome|start here|getting started|course introduction|first class|course overview|orientation)\b/i;
  const outlineTitle = value => outlineWords.test(String(value ?? '').replace(/_/g, ' '));

  function syllabusCandidates(materials, news, courseId) {
    const exact = materials.filter(item => outlineTitle(item.title) || outlineTitle(item.file));
    const announcements = (news ?? []).slice(0, 40).flatMap(item => {
      const body = item.Body?.Html ?? item.Body?.Text ?? '';
      const doc = new DOMParser().parseFromString(String(body), 'text/html');
      const links = [...doc.querySelectorAll('a[href]')].flatMap((anchor, index) => {
        const url = schoolLink(anchor.getAttribute('href'));
        const title = safe(anchor.textContent);
        return url && (outlineTitle(title) || outlineTitle(url.pathname))
          ? [{ id: 'news-' + item.Id + '-' + index, title: title || 'Course outline', link: url.href }] : [];
      }).slice(0, 6);
      if (links.length) return links;
      const excerpt = safe(doc.body.textContent, 500);
      return outlineTitle(item.Title) || outlineTitle(excerpt) ? [{
        id: 'news-' + item.Id, title: item.Title, excerpt, link: `/d2l/lms/news/main.d2l?ou=${encodeURIComponent(courseId)}`
      }] : [];
    });
    const introductory = exact.length || announcements.length ? [] : materials.filter(item =>
      item.introductory && (introductoryWords.test(item.title) || /\b(?:slides|notes|overview|lecture)\b/i.test(item.title))).slice(0, 4);
    return [...exact, ...announcements, ...introductory].slice(0, 12).map(item => ({
      ...item, kind: 'syllabus', dueAt: undefined,
      excerpt: item.excerpt ?? (introductory.includes(item) ? 'Introductory material that may describe the course.' : undefined)
    }));
  }

  async function materialLinks(course, provider, version, doc) {
    const id = encodeURIComponent(course.id);
    if (provider === 'canvas') {
      const { rows } = await pages(`/api/v1/courses/${id}/modules?include[]=items&per_page=25`, 2);
      return [
        { id:'syllabus', title:'Course syllabus', link:`/courses/${id}/assignments/syllabus`, kind:'material' },
        ...rows.flatMap(module => (module.items ?? []).filter(item => item.published !== false && ['File', 'Page'].includes(item.type))
          .map(item => ({ id:item.id, title:item.title, link:item.html_url, kind:'material' })))
      ].slice(0, 40);
    }
    if (provider === 'brightspace' && version) {
      const { payload } = await request(`/d2l/api/le/${version}/${id}/content/toc`, 'json');
      const stack = list(payload?.Modules).slice(0, 150).map(module => ({ module, introductory: false }));
      const rows = [];
      for (let count = 0; stack.length && count < 150 && rows.length < 400; count++) {
        const { module, introductory: parentIntro } = stack.shift();
        if (module.IsHidden) continue;
        const introductory = parentIntro || introductoryWords.test(module.Title ?? '');
        stack.push(...list(module.Modules).slice(0, 150).map(child => ({ module: child, introductory })));
        for (const topic of list(module.Topics).slice(0, 400 - rows.length)) {
          if (topic.IsHidden || !topic.TopicId || !topic.Title) continue;
          rows.push({ id:topic.TopicId, title:topic.Title, link:`/d2l/le/content/${id}/viewContent/${encodeURIComponent(topic.TopicId)}/View`,
            dueAt: topic.DueDate, file: topic.Url, introductory, kind:'material' });
        }
      }
      return rows;
    }
    return [...doc.querySelectorAll('main a[href], [role=main] a[href], #region-main a[href]')].flatMap(anchor => {
      const url = schoolLink(anchor.getAttribute('href'));
      if (!url || !(/\/mod\/(?:resource|book|page|folder)\/view\.php$/.test(url.pathname) ||
        /\/outline\/(?:file|document)\//.test(url.pathname))) return [];
      return [{ id:calendarLinkId(url), title:anchor.textContent, link:url.href, kind:'material' }];
    }).slice(0, 40);
  }

  const calendarLinkId = url => String(url.searchParams.get('id') ?? url.pathname);

  async function discover(session) {
    try {
      if (location.protocol !== 'https:') throw new Error('Open an HTTPS LMS tab.');
      const provider = session.provider;
      let catalog;
      if (provider === 'canvas' || provider === 'brightspace') {
        try { catalog = provider === 'canvas' ? await canvasCourses() : await brightspaceCourses(); }
        catch { catalog = { courses: visibleCourses(provider), notice: 'The LMS API did not respond. Review courses visible on this page.' }; }
      } else {
        catalog = { courses: visibleCourses(provider), notice: 'This scan uses course links visible in the browser. Check the results against your LMS calendar.' };
      }
      return { ...catalog, origin, courses: catalog.courses.map(row => ({ ...row, ...isCurrent(row, session) }))
        .sort((a, b) => Number(b.inTerm) - Number(a.inTerm) || Number(!!b.upcoming) - Number(!!a.upcoming) ||
          Number(a.otherTerm) - Number(b.otherTerm) || Number(b.recentActivity) - Number(a.recentActivity)).slice(0, 80) };
    } catch (error) { return { error: error.message || 'Could not list courses.' }; }
  }

  async function scan({ session, catalog, courses, includeMaterials = false, includeGrades = false }) {
    try {
      const warnings = [];
      const result = [];
      for (let index = 0; index < courses.length; index += 3) {
        const slice = courses.slice(index, index + 3);
        const responses = await Promise.allSettled(slice.map(async course => {
          let doc = document;
          let data;
          if (session.provider === 'canvas') data = await canvasItems(course, session);
          else if (session.provider === 'brightspace') data = await brightspaceItems(course, session, catalog.le);
          else {
            const here = courseExternalId(new URL(location.href), session.provider) === course.id;
            doc = here ? document : await request(course.url, 'html');
            data = { rows: visibleItems(doc, course, session.provider), incomplete: true };
          }
          if (includeMaterials || session.provider === 'brightspace') {
            let materials = [];
            try { materials = await materialLinks(course, session.provider, catalog.le, doc); }
            catch { if (includeMaterials) data.incomplete = true; }
            const candidates = session.provider === 'brightspace' ? syllabusCandidates(materials, data.news, course.id) : [];
            const candidateIds = new Set(candidates.map(item => item.id));
            data.rows.unshift(...candidates);
            if (includeMaterials) data.rows.push(...materials.filter(item => !candidateIds.has(item.id)).slice(0, 40));
          }
          if (includeGrades && session.provider === 'brightspace' && catalog.le) {
            try { data.rows.push(...await brightspaceOwnGrades(course, catalog.le)); }
            catch { data.gradeUnavailable = true; }
          }
          return data;
        }));
        for (const [offset, response] of responses.entries()) {
          const course = slice[offset];
          if (response.status === 'rejected' || response.value.incomplete) {
            warnings.push(safe(`${course.name}: some assignments or announcements may need review on the school site.`, 240));
          }
          if (response.status === 'fulfilled' && response.value.gradeUnavailable)
            warnings.push(safe(`${course.name}: grades were unavailable. Check the Grades page at your school.`, 240));
          const entries = response.status === 'fulfilled' ? response.value.rows.map(row => formatItem(row, session)).filter(Boolean) : [];
          const items = [...new Map(entries.map(item => [item.id, item])).values()].slice(0, 300);
          result.push({ id: course.id, name: course.name, code: course.code, items });
        }
      }
      return { provider: session.provider, origin, courses: result, warnings: warnings.slice(0, 25), ...(catalog.account ? { account: catalog.account } : {}) };
    } catch (error) { return { error: error.message || 'Could not read class updates.' }; }
  }

  globalThis.motionLms = { discover, scan };
})();
