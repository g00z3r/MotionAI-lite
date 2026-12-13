// Human annotations from the source documents, before the held-out parser run.
// These are derived facts/labels, not copies of the copyrighted outlines.
export interface ExpectedAssessment {name:string;pattern:string;date:string|null;weight:number|null;source?:string}
const row=(name:string,pattern:string,date:string|null,weight:number|null,source?:string):ExpectedAssessment=>({name,pattern,date,weight,source});
export const syllabusExpected:Record<string,{code:string;codeNeedsReview?:boolean;assessments:ExpectedAssessment[];recurrences:{kind:string;days:number[];start:string;end:string}[];officeEntries:number}>={
 classics:{code:'GKROMST 2K03',assessments:[
  row('Primary source analysis','^In.Class Primary Source Analysis','2026-10-09',10,'pp. 2–3, evaluation table and assessment details'),
  row('Scaffolded essay','^Scaffolded Essay',null,30,'p. 3, parent row; 30% includes the in-class essay'),
  ...['Research question/thesis','Abstract','Annotated Bibliography','Outline'].map((name,i)=>row(name,i===0?'^Research question':'^'+name+'$', ['2026-10-30','2026-11-06','2026-11-13','2026-11-20'][i],null,'pp. 3–4, nested rows; 10% applies to the four components together')),
  row('In-class essay','^In.Class Essay','2026-11-27',20,'pp. 3–4, final essay component'),
  row('Midterm','^Midterm','2026-11-02',25,'p. 3, evaluation table and details'),
  row('Final exam','^Final Exam',null,35,'pp. 3–4, date to be announced')
 ],recurrences:[],officeEntries:1},
 'problem-solving':{code:'HUMAN 2PS1',assessments:[
  row('Quizzes','^Quizzes',null,20,'pp. 3–4, assessment item 1, ongoing'),
  row('Active learning aggregate','^Active Learning Exercises$',null,30,'p. 4, assessment item 2, two at 15% each'),
  row('First active learning exercise','^Active Learning Exercise (?:1|#1)$','2026-09-28',15,'p. 4, first listed date'),
  row('Second active learning exercise','^Active Learning Exercise (?:2|#2)$','2026-10-26',15,'p. 4, second listed date'),
  row('Cumulative project','Cumulative Project$',null,50,'p. 4, assessment item 3, combined weight'),
  row('Problem statement','^Problem Statement$',null,null,'p. 4, November 9 in summary conflicts with November 6 in prose'),
  row('Action pathways memo','(?:action pathways|cumulative project 2)','2026-12-03',null,'p. 4, second phase')
 ],recurrences:[{kind:'lecture',days:[2],start:'12:30',end:'13:20'},{kind:'officeHours',days:[1],start:'14:00',end:'15:00'},{kind:'officeHours',days:[5],start:'11:00',end:'12:00'}],officeEntries:3},
 adaptability:{code:'HUMAN 2AR1',codeNeedsReview:true,assessments:[
  row('Position paper','^Position Paper','2026-09-24',15,'p. 4, assessment item 1'),
  row('Quizzes','^Quizzes',null,20,'p. 4, assessment item 2, ongoing'),
  row('Active learning aggregate','^Active Learning Exercises$',null,30,'p. 4, assessment item 3, two at 15% each'),
  row('First active learning exercise','^Active Learning Exercise (?:1|#1)$','2026-10-21',15,'p. 4, first listed date'),
  row('Second active learning exercise','^Active Learning Exercise (?:2|#2)$','2026-11-05',15,'p. 4, second listed date'),
  row('Blueprint','^Adaptability.*Blueprint','2026-12-10',35,'p. 4, assessment item 4')
 ],recurrences:[{kind:'officeHours',days:[1],start:'14:00',end:'15:00'},{kind:'officeHours',days:[5],start:'11:00',end:'12:00'}],officeEntries:3},
 calculus:{code:'ARTSSCI 1D06',assessments:[
  ...['2019-09-13','2019-09-27','2019-10-11','2019-11-08','2019-11-22','2020-01-17','2020-01-31','2020-02-14','2020-03-13','2020-03-27'].map((d,i)=>row(`Assignment ${i+1}`,`^Assignment ${i+1}$`,d,null)),
  ...['2019-09-20','2019-10-04','2019-10-25','2019-11-15','2019-11-29','2020-01-24','2020-02-07','2020-02-28','2020-03-20','2020-04-03'].map((d,i)=>row(`Quiz ${i+1}`,`^Quiz ${i+1}$`,d,null)),
  row('Test 1','^Test 1$','2019-10-30',30),row('Test 2','^Test 2$','2020-03-04',null),row('Project','^Project$','2020-02-11',10),row('Mid-year exam','^Mid[- ]year Exam',null,null),row('Final exam','^Final Exam',null,30),row('Homework and quizzes','^Homework/quizzes$',null,20),row('Combined tests','^Tests 1 & 2$',null,20)
 ],recurrences:[{kind:'officeHours',days:[3],start:'15:30',end:'16:30'}],officeEntries:2},
 history:{code:'History 721',assessments:[row('Participation','^Participation in seminar',null,35),row('Prospectus','^Research paper prospectus',null,10),row('Draft presentation','^Presentation of draft research paper',null,10),row('Critique','^Critique of another',null,5),row('Final paper','^Research paper final draft','2024-04-24',40)],recurrences:[],officeEntries:1},
 civil:{code:'CIVENG 4K04',assessments:[...Array.from({length:9},(_,i)=>row(`Assignment ${i+1}`,`^Assignment ${i+1}$`,null,null)),row('Test 1','^Term Test 1$','2025-10-21',null),row('Test 2','^Term Test 2$','2025-11-18',null),row('Assignments category','^Assignments$',null,20),row('Tests category','^Term Tests$',null,40),row('Final exam','^Final Exam',null,40)],recurrences:[{kind:'tutorial',days:[2],start:'16:30',end:'18:20'}],officeEntries:2},
 laboratory:{code:'MECHENG 4P03',assessments:[row('Combined prelab presentation and postlab assignment','(?:Pre.?Lab.*Presentation|Post.?Lab.*Assignment)',null,70),row('Full lab reports','Full Lab Reports',null,30)],recurrences:[{kind:'officeHours',days:[2,4],start:'12:30',end:'13:30'}],officeEntries:2},
 biochemistry:{code:'BIOCHEM 4E03',assessments:[row('Quiz 1','^Quiz 1','2024-09-16',1),row('Quiz 2','^Quiz 2','2024-09-25',1.5),row('Quiz 3','^Quiz 3','2024-10-08',1.5),row('Quiz 4','^Quiz 4','2024-10-28',1.5),row('Quiz 5','^Quiz 5','2024-11-08',1.5),row('Quiz 6','^Quiz 6','2024-11-25',1.5),row('Midterm 1','^Midterm 1','2024-10-09',null),row('Midterm assignment','^(?:Midterm Assignment|Assignments)','2024-11-11',11.5),row('Final exam','^Final Exam',null,50)],recurrences:[{kind:'officeHours',days:[1],start:'09:30',end:'11:00'},{kind:'lecture',days:[1,3],start:'08:30',end:'09:20'},{kind:'lecture',days:[5],start:'10:30',end:'11:20'}],officeEntries:2},
 history769:{code:'History 769',assessments:[row('Reading analyses','^Analysis of Readings',null,30),row('Participation','^Participation and Engagement',null,18),row('Teaching presentation','^Teaching Style Presentation',null,12),row('First paper/presentation','^First Historiographical Paper','2020-10-29',18),row('Second paper/presentation','^Second Historiographical Paper','2020-12-10',22)],recurrences:[{kind:'seminar',days:[2],start:'09:30',end:'12:20'}],officeEntries:1}
};

// Semantic annotations keep group totals distinct from assessable leaves.
export const syllabusStructures: Record<string,{
  groups:{pattern:string;weight:number;children?:string[];flexible?:{count:number;itemWeight:number;before:string}}[];
}> = {
  classics:{groups:[{pattern:'^Scaffolded Essay$',weight:30,children:['^Research question','^Abstract$','^Annotated Bibliography$','^Outline$','^In.Class Essay$']}]},
  'problem-solving':{groups:[
    {pattern:'^Quizzes$',weight:20,flexible:{count:5,itemWeight:4,before:'2026-10-27'}},
    {pattern:'^Active Learning Exercises$',weight:30,children:['^Active Learning Exercise 1$','^Active Learning Exercise 2$']},
    {pattern:'Cumulative Project$',weight:50,children:['^Problem Statement$','(?:action pathways|cumulative project 2)']}
  ]},
  adaptability:{groups:[
    {pattern:'^Quizzes$',weight:20,flexible:{count:5,itemWeight:4,before:'2026-10-22'}},
    {pattern:'^Active Learning Exercises$',weight:30,children:['^Active Learning Exercise 1$','^Active Learning Exercise 2$']}
  ]}
};
