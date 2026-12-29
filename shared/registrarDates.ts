export const schools = [
  { id: 'mcmaster', name: 'McMaster University', url: 'https://registrar.mcmaster.ca/dates-and-deadlines/' },
  { id: 'waterloo', name: 'University of Waterloo', url: 'https://uwaterloo.ca/important-dates/undergraduate' },
  { id: 'york', name: 'York University', url: 'https://registrar.yorku.ca/enrol/dates' }
] as const;

export type SchoolId = typeof schools[number]['id'];
export interface RegistrarDate { title: string; start: string; end: string; source: string }
export interface SchoolDateSelection { school: SchoolId; term: string; preview: string }
export const schoolDatePreview = (dates: RegistrarDate[]) => JSON.stringify(dates.map(({ title, start, end, source }) => [title, start, end, source]));
export interface RegistrarTerm { label: string; start: string; end: string; source: string; importantDates?: RegistrarDate[] }

const waterlooYear = schools[1].url + '/2026-2027';
const yorkYear = schools[2].url + '/2026-2027/fall-winter';
const readingWeek = (start: string, end: string, source: string): RegistrarDate => ({ title: 'Reading week', start, end, source });
const finalExams = (start: string, end: string, source: string): RegistrarDate => ({ title: 'Final exam period', start, end, source });
const waterlooExams = waterlooYear + '/final-examination-period';
const waterlooReading = waterlooYear + '/reading-week';
const mac = schools[0].url;
export const publishedTerms: Record<SchoolId, RegistrarTerm[]> = {
  mcmaster: [
    { label: 'Fall 2026', start: '2026-09-08', end: '2026-12-23', source: mac,
      importantDates: [readingWeek('2026-10-12', '2026-10-18', mac), finalExams('2026-12-11', '2026-12-23', mac)] },
    { label: 'Winter 2027', start: '2027-01-04', end: '2027-04-22', source: mac,
      importantDates: [readingWeek('2027-02-15', '2027-02-21', mac), finalExams('2027-04-09', '2027-04-22', mac)] },
    { label: 'Spring/Summer 2027', start: '2027-05-03', end: '2027-08-13', source: mac }
  ],
  waterloo: [
    { label: 'Fall 2026', start: '2026-09-09', end: '2026-12-23', source: waterlooExams,
      importantDates: [readingWeek('2026-10-10', '2026-10-18', waterlooReading), finalExams('2026-12-10', '2026-12-23', waterlooExams)] },
    { label: 'Winter 2027', start: '2027-01-11', end: '2027-04-30', source: waterlooExams,
      importantDates: [readingWeek('2027-02-13', '2027-02-21', waterlooReading), finalExams('2027-04-15', '2027-04-30', waterlooExams)] },
    { label: 'Spring 2027', start: '2027-05-10', end: '2027-08-21', source: waterlooExams,
      importantDates: [finalExams('2027-08-09', '2027-08-21', waterlooExams)] }
  ],
  york: [
    { label: 'Fall 2026', start: '2026-09-09', end: '2026-12-23', source: yorkYear,
      importantDates: [readingWeek('2026-10-10', '2026-10-16', yorkYear), finalExams('2026-12-10', '2026-12-23', yorkYear)] },
    { label: 'Winter 2027', start: '2027-01-04', end: '2027-04-24', source: yorkYear,
      importantDates: [readingWeek('2027-02-13', '2027-02-19', yorkYear), finalExams('2027-04-07', '2027-04-24', yorkYear)] }
  ]
};
