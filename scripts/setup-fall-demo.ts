import { mkdir, readFile, rename, writeFile, copyFile, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createConnection } from 'node:net';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { createFallDemo, demoProfileId, fallTerm } from '../server/core/fallDemo';
import { openAcademicClock, simulationStart } from '../server/core/academicClock';
import { profileConfig, validateWorkspacePaths } from '../server/core/workspacePaths';
import { syllabusDraftSchema } from '../server/features/academic/academicSchema';
import { syllabusKey } from '../server/features/academic/syllabus';
import { localTimestamp } from '../server/features/accountability/conversation/resolution';
import { academicOccurrences, calendarDay } from '../shared/academicCalendar';
import type { CourseDocument } from '../shared/types';

const outlines = [
  { file:'compsci-2lc3.pdf', code:'COMPSCI 2LC3', url:'https://www.cas.mcmaster.ca/~kahl/CS2LC3/2026/COMPSCI_2LC3_Fall-2026_Outline.pdf', difficulty:5, confidence:3, target:84, weekly:285, color:'#4d7ab4' },
  { file:'math-3gr3.pdf', code:'MATH 3GR3', url:'https://mcmaster.simplesyllabusca.com/api2/doc-html/efofzv5uq/Fall-2026-MATH-3GR3-C01-VANTUYLA-Abstract-Algebra', difficulty:5, confidence:2, target:82, weekly:285, color:'#8870c9' },
  { file:'commerce-3mc3.pdf', code:'COMMERCE 3MC3', url:'https://ug.degroote.mcmaster.ca/wp-content/uploads/sites/91/2026/08/COMM-3MC3-F26-C02-C08-Malik.pdf', difficulty:3, confidence:4, target:87, weekly:205, color:'#ad6e45' },
  { file:'commerce-3mb3.pdf', code:'COMMERCE 3MB3', url:'https://ug.degroote.mcmaster.ca/wp-content/uploads/sites/91/2026/08/COMM-3MB3-F26-Hupfer.pdf', difficulty:3, confidence:3, target:85, weekly:205, color:'#418c73' },
  { file:'commerce-3ka3.pdf', code:'COMMERCE 3KA3', url:'https://ug.degroote.mcmaster.ca/wp-content/uploads/sites/91/2026/08/COMM-3KA3-F26-course-outline-Montazemi.1-1.pdf', difficulty:4, confidence:3, target:86, weekly:230, color:'#ad6686' }
];
const files = resolve('data/fall-2026-sources');
const { realDb, realUploads, demoDb, demoUploads } = profileConfig();
const clockFile = resolve(process.env.MOTION_CLOCK_PATH || join(dirname(demoDb),'clock.json'));
const extract = process.argv.includes('--extract');
const reset = process.argv.includes('--reset');
validateWorkspacePaths(realDb, realUploads, demoDb, demoUploads, clockFile);

async function alreadyExists(file:string) {
  try { await stat(file); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}

if (extract) {
  const context = createFallDemo();
  const { importSyllabus } = await import('../server/features/academic/syllabus');
  for (const outline of outlines) {
    const result = await importSyllabus({filename:outline.file,pdfBase64:(await readFile(join(files,outline.file))).toString('base64')},context);
    await writeFile(join(files,`${outline.file}.extracted.json`), JSON.stringify(result,null,2));
    console.log(`${outline.code}: ${result.extraction?.pages} pages, ${result.draft?.assessments.length} draft assessments, ${result.extraction?.ai?.tasks || 0} model tasks`);
  }
} else {
  const exists = await alreadyExists(demoDb);
  if (exists && !reset) throw new Error('The demo already exists. Use --reset to back it up and recreate it from the reviewed cache.');
  await new Promise<void>((done,reject)=>{
    const connection=createConnection({host:'127.0.0.1',port:Number(process.env.PORT || 3001)});
    connection.once('connect',()=>{connection.destroy();reject(new Error('Stop the running MotionAI API before replacing its demo database.'));});
    connection.once('error',error=>error.code==='ECONNREFUSED'?done():reject(error));
  });
  if (exists) {
    const current = JSON.parse(await readFile(demoDb,'utf8')) as {terms?:Record<string,{profile:{id:string}}>};
    if (!current.terms || !Object.values(current.terms).length || !Object.values(current.terms).every(term=>term.profile.id===demoProfileId))
      throw new Error('This database is not the Fall 2026 demonstration profile.');
  }
  const reviews = await Promise.all(outlines.map(async outline=>{
    const bytes = await readFile(join(files,outline.file));
    const importKey = syllabusKey(bytes);
    const review = JSON.parse(await readFile(join(files,`${outline.file}.reviewed.json`),'utf8'));
    const draft = syllabusDraftSchema.parse(review.draft);
    if (review.sha256 !== importKey || draft.courseCode !== outline.code || draft.details?.term !== 'Fall 2026')
      throw new Error(`${outline.file}: the reviewed source hash, course code, or term does not match.`);
    return {outline,bytes,importKey,draft};
  }));
  const stagingDb = join(dirname(demoDb),`.build-${randomUUID()}.json`);
  const store = await openStore(stagingDb,{seed:createFallDemo,uploadDirectory:demoUploads});
  const services = createServices(store);
  for (const {outline,bytes,importKey,draft} of reviews) {
    const result = await services.confirmSyllabus({sourceRevision:store.read().revision,semesterId:fallTerm.id,importKey,filename:outline.file,pdfBase64:bytes.toString('base64'),draft});
    const course = store.read().courses.find(c=>c.id===result.courseId)!;
    await services.saveCourse({...course,color:outline.color,difficulty:outline.difficulty,confidence:outline.confidence,targetGrade:outline.target});
    const goal = store.read().goals.find(g=>g.courseId===course.id)!;
    await services.updateAcademicGoal({goalId:goal.id,targetGrade:outline.target,weeklyMinutes:outline.weekly});
    const provenance: CourseDocument['provenance'] = {sourceUrl:outline.url,term:'Fall 2026',courseCode:outline.code,sha256:importKey,
      format:outline.code==='MATH 3GR3'?'official-html-print':'source-pdf',review:'source-checked'};
    await store.mutate(state=>{state.documents.find(d=>d.id===result.documentId)!.provenance=provenance;});
  }
  const zone = store.read().profile.timezone;
  for (let date='2026-09-05';date<=fallTerm.end;date=calendarDay(date,7)) {
    await services.addCommitment({title:'Campus café shift',start:localTimestamp(date,'10:00',zone),end:localTimestamp(date,'16:00',zone)});
  }
  await services.addCommitment({title:'Demo · commute and orientation',start:localTimestamp('2026-09-02','10:00',zone),end:localTimestamp('2026-09-02','12:00',zone)});
  const proposal = await services.generateSemesterPlan({start:fallTerm.start,end:fallTerm.end});
  await services.applyScheduleChanges({proposalId:proposal.id,approved:true});
  const saved=store.read();
  if(saved.courses.length!==5 || saved.documents.length!==5 || !saved.sessions.length || saved.logs.length || saved.checkIns.length || saved.assessments.some(a=>a.gradePercent!==null))
    throw new Error('The assembled demo failed the preservation and completeness checks.');
  const classes = academicOccurrences(saved,fallTerm.start,fallTerm.end).filter(a=>a.confirmed&&!a.optional);
  if (!classes.length || classes.some(a=>a.date>fallTerm.sessional.teachingEnd && a.kind!=='assessment')) throw new Error('The demo class calendar is incomplete.');
  if (exists) {
    const backup=join(dirname(demoDb),'backups',new Date().toISOString().replace(/[:.]/g,'-'));
    await mkdir(backup,{recursive:true});
    await copyFile(demoDb,join(backup,basename(demoDb)));
    if (await alreadyExists(clockFile)) await copyFile(clockFile,join(backup,'clock.json'));
    console.log(`Previous demo backed up to ${backup}. Its immutable document blobs remain in ${demoUploads}.`);
  }
  await rename(stagingDb,demoDb);
  const clock = await openAcademicClock(clockFile);
  const { today, profile } = createFallDemo();
  await clock.change({mode:'simulation',date:today,time:simulationStart.time},profile.timezone);
  console.log(`Created ${saved.semester.label}: ${saved.courses.length} courses, ${saved.assessments.length} complete assessments, ${classes.length} protected occurrences, ${saved.sessions.length} planned sessions, ${proposal.unscheduledMinutes} minutes beyond capacity.`);
}
