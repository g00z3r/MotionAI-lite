import { publishedTerms, schools, type RegistrarTerm, type SchoolId } from '../../../shared/registrarDates';

const months = 'January February March April May June July August September October November December'.split(' ');
const monthDay = new RegExp(`\\b(${months.join('|')})\\s+(\\d{1,2})(?:\\s*[–—-]\\s*(\\d{1,2}))?`, 'gi');
const plain = (html: string) => html.replace(/<(?:script|style|sup)\b[^>]*>[\s\S]*?<\/(?:script|style|sup)>/gi, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&(?:nbsp|#160|#8239);/gi, ' ')
  .replace(/&(?:ndash|#8211);/gi, '–').replace(/&(?:mdash|#8212);/gi, '—').replace(/\s+/g, ' ').trim();

function dates(text: string, year: number) {
  return [...text.matchAll(monthDay)].flatMap(([, month, first, last]) => [first, ...(last ? [last] : [])].flatMap(day => {
    const monthNumber = months.findIndex(value => value.toLowerCase() === month.toLowerCase()) + 1;
    const iso = `${year}-${String(monthNumber).padStart(2, '0')}-${day.padStart(2, '0')}`;
    const time = Date.parse(iso);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === iso ? [iso] : [];
  }));
}

async function page(url: string) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(4500) });
  if (!response.ok || !response.headers.get('content-type')?.includes('text/html') || !response.body) return '';
  const decoder = new TextDecoder();
  let html = '', bytes = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.length;
      if (bytes > 2_000_000) { await reader.cancel(); return ''; }
      html += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return html + decoder.decode();
}

const rows = (table: string) => [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
  .map(([, row]) => [...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(([, cell]) => plain(cell)));

export function tableRegistrarTerms(html: string, school: 'mcmaster' | 'york', year: number, source: string) {
  const tables = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)];
  for (const table of tables) {
    const cells = rows(table[1]);
    const starts = cells.find(row => /^Classes (?:begin|start)$/i.test(row[0] ?? ''));
    if (!starts || !cells.slice(0, 3).some(row => row.some(cell => /^Fall\b/i.test(cell)) && row.some(cell => /^Winter\b/i.test(cell)))) continue;
    if (school === 'mcmaster') {
      const preceding = plain(html.slice(Math.max(0, table.index! - 1800), table.index));
      const heading = [...preceding.matchAll(/fall\s*\/\s*winter(?:\s+term)?\s+(20\d\d)\s*[-–—]\s*\d{2,4}/gi)].at(-1);
      if (Number(heading?.[1]) !== year) continue;
    } else if (!plain(html.slice(0, table.index)).includes(`${year}-${year + 1}`)) continue;
    return [{ season: 'Fall', column: 1, year }, { season: 'Winter', column: school === 'york' ? 3 : 2, year: year + 1 }]
      .flatMap(term => {
        const finals = cells.find(row => (school === 'york' ? new RegExp(`^${term.season} examinations\\b`, 'i') : /^Final examinations$/i).test(row[0] ?? ''));
        const start = dates(starts[term.column] ?? '', term.year)[0];
        const end = dates(finals?.[term.column] ?? '', term.year).at(-1);
        return safeTerm(term.season, term.year, start, end, source);
      });
  }
  return [];
}

function safeTerm(season: string, year: number, start: string | undefined, end: string | undefined, source: string): RegistrarTerm[] {
  return start && end && start < end && (Date.parse(end) - Date.parse(start)) / 86400000 <= 150
    ? [{ label: `${season} ${year}`, start, end, source }] : [];
}

const cache = new Map<SchoolId, { until: number; request: Promise<RegistrarTerm[]> }>();
export function registrarTerms(school: SchoolId) {
  const previous = cache.get(school);
  if (previous && previous.until > Date.now()) return previous.request;
  const request = refresh(school).then(current => [...new Map([...publishedTerms[school], ...current].map(term => [term.label, term])).values()]
    .sort((a, b) => a.start.localeCompare(b.start))).catch(() => publishedTerms[school]);
  cache.set(school, { until: Date.now() + 60 * 60_000, request });
  return request;
}

async function refresh(school: SchoolId) {
  const now = new Date();
  const year = now.getUTCFullYear() - Number(now.getUTCMonth() < 7);
  const base = schools.find(value => value.id === school)!.url;
  if (school === 'mcmaster') return tableRegistrarTerms(await page(base), school, year, base);
  if (school === 'york') {
    const source = `${base}/${year}-${year + 1}/fall-winter`;
    return tableRegistrarTerms(await page(source), school, year, source);
  }
  const prefix = `${base}/${year}-${year + 1}`;
  const source = prefix + '/final-examination-period';
  const [starts, ends] = await Promise.all([page(prefix + '/classes-begin'), page(source)]);
  return ['Fall', 'Winter', 'Spring'].flatMap((season, index) => {
    const termYear = year + Number(index > 0);
    const pattern = new RegExp(`\\b${season} ${termYear}\\s+((?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),[^.]{3,100}?\\b${termYear}\\b(?:\\s+to\\s+[^.]{3,70}?\\b${termYear}\\b)?)`, 'i');
    const extract = (html: string) => dates(plain(html).match(pattern)?.[1] ?? '', termYear);
    return safeTerm(season, termYear, extract(starts)[0], extract(ends).at(-1), source);
  });
}
