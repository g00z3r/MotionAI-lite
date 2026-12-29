export const schools = [
  { id: 'mcmaster', name: 'McMaster University', url: 'https://registrar.mcmaster.ca/dates-and-deadlines/' },
  { id: 'waterloo', name: 'University of Waterloo', url: 'https://uwaterloo.ca/important-dates/undergraduate' },
  { id: 'york', name: 'York University', url: 'https://registrar.yorku.ca/enrol/dates' }
] as const;

export type SchoolId = typeof schools[number]['id'];
export interface RegistrarTerm { label: string; start: string; end: string; source: string }

const waterlooYear = schools[1].url + '/2026-2027';
const yorkYear = schools[2].url + '/2026-2027/fall-winter';
export const publishedTerms: Record<SchoolId, RegistrarTerm[]> = {
  mcmaster: [
    { label: 'Fall 2026', start: '2026-09-08', end: '2026-12-23', source: schools[0].url },
    { label: 'Winter 2027', start: '2027-01-04', end: '2027-04-22', source: schools[0].url },
    { label: 'Spring/Summer 2027', start: '2027-05-03', end: '2027-08-13', source: schools[0].url }
  ],
  waterloo: [
    { label: 'Fall 2026', start: '2026-09-09', end: '2026-12-23', source: waterlooYear + '/final-examination-period' },
    { label: 'Winter 2027', start: '2027-01-11', end: '2027-04-30', source: waterlooYear + '/final-examination-period' },
    { label: 'Spring 2027', start: '2027-05-10', end: '2027-08-21', source: waterlooYear + '/final-examination-period' }
  ],
  york: [
    { label: 'Fall 2026', start: '2026-09-09', end: '2026-12-23', source: yorkYear },
    { label: 'Winter 2027', start: '2027-01-04', end: '2027-04-24', source: yorkYear }
  ]
};
