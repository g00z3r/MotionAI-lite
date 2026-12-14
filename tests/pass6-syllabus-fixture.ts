import { positionedPdfPages } from './pdf-fixture';

export function winterOutline() {
 const lines = (rows:string[])=>rows.map(text=>({text}));
 return positionedPdfPages([
  {lines:lines(['STAT 2X03 - Applied Statistics','Winter 2027','Instructor Information','Dr. Ada Chen',
   'Classes begin January 4, 2027', 'Lecture: Tuesday, Wednesday and Friday 10:30 to 11:20 am',
   'Tutorial: Wednesday 2:30 to 3:20 pm','Assessment','2 Midterm tests: 40% total','Final Exam: 60% TBA'])},
  {size:[792,612],lines:lines(['Course information','Contact email: achen@example.edu',
   'No calculators are allowed.', 'allowed. The tentative test dates are',
   'Midterm 1: February 5; Midterm 2. March 5'])},
  {lines:lines(['Instructor Information','Jordan Chen','Email: jordan.chen@example.edu','Office: Room 305'])}
 ]);
}
