import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServices } from '../server/core/services';
import { openStore } from '../server/core/store';
import { academicOccurrences } from '../shared/academicCalendar';
import { studyCapacity } from '../shared/studyCapacity';
import { localParts } from '../shared/calendarTime';
import { extractPdfLayout } from '../server/features/academic/pdfLayout';
import type { TimetableMeeting } from '../shared/timetable';
import { imageOnlyPdf, positionedPdf } from './pdf-fixture';

const timetableRow=(patch:Partial<TimetableMeeting>={})=>({id:'source-image:1:1',code:'STAT 210',kind:'lecture',section:'C01',day:1,start:'09:30',end:'10:20',
  location:'Science 203',evidence:{page:1,text:'STAT 210\nLecture\n9:30 AM - 10:20 AM\nScience 203',method:'table'},include:true,issues:[],...patch}) satisfies TimetableMeeting;

async function isolated(run:(store:Awaited<ReturnType<typeof openStore>>,api:ReturnType<typeof createServices>)=>Promise<void>) {
  const temp=await mkdtemp(join(tmpdir(),'motion-timetable-'));
  const prior=process.env.MOTION_EMPTY_WORKSPACE;
  process.env.MOTION_EMPTY_WORKSPACE='1';
  try {
    const store=await openStore(join(temp,'db.json'));
    const api=createServices(store);
    await api.updateSemester({label:'Fall 2026',start:'2026-09-01',end:'2026-12-18'});
    await store.mutate(state=>{state.today='2026-09-01';});
    await run(store,api);
  } finally {
    if (prior===undefined) delete process.env.MOTION_EMPTY_WORKSPACE;
    else process.env.MOTION_EMPTY_WORKSPACE=prior;
    await rm(temp,{recursive:true,force:true});
  }
}

test('timetable preview reconciles a compact syllabus code and fills a missing activity without changing academic state until approval',async()=>{
  await isolated(async(store,api)=>{
    const course=await api.saveCourse({code:'STAT210',name:'Statistical Models',color:'#123456',difficulty:3,confidence:3,targetGrade:80});
    const original=await api.saveAcademicActivity({activity:{courseId:course.id,kind:'lecture',title:'Lecture',optional:false,confirmed:false}});
    await api.saveTeachingException({exception:{title:'Reading week',startDate:'2026-10-12',endDate:'2026-10-16',kind:'break'}});
    const before=store.read();
    const input={semesterId:before.semester.id,sourceRevision:before.revision,useSemesterDates:true,meetings:[timetableRow(),timetableRow({id:'source-image:1:2',day:3}),timetableRow({id:'second-source:1:1'})]};
    assert.equal((await api.previewTimetable({...input,useSemesterDates:false})).actions[0].status,'review');
    const preview=await api.previewTimetable(input);
    assert.deepEqual(preview.actions.map(row=>row.status),['update','add','keep']);
    assert.deepEqual(store.read(),before);
    const results=await Promise.allSettled([api.confirmTimetable(input),api.confirmTimetable(input)]);
    assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
    const after=store.read();
    assert.equal(after.courses.length,1);
    assert.equal(after.courses[0].id,course.id);
    assert.equal(after.academicActivities?.length,2);
    assert.equal(after.academicActivities?.[0].id,original.id);
    assert.equal(after.academicActivities?.[0].evidence?.at(-1)?.text,input.meetings[0].evidence?.text);
    assert.equal(studyCapacity(after,'2026-09-07').classes.length,1);
    assert.equal(studyCapacity(after,'2026-10-12').classes.length,0);
    assert.equal(after.sessions.length,0);
    const repeated={...input,sourceRevision:after.revision};
    assert.deepEqual((await api.previewTimetable(repeated)).actions.map(row=>row.status),['keep','keep','keep']);
    assert.equal((await api.confirmTimetable(repeated)).changed,0);
    assert.deepEqual(store.read(),after);
  });
});

test('revised timetable previews a future-only update and rejects protected conflicts and stale reviews',async()=>{
  await isolated(async(store,api)=>{
    const initial=store.read(), base={semesterId:initial.semester.id,useSemesterDates:true};
    await api.confirmTimetable({...base,sourceRevision:initial.revision,meetings:[timetableRow()]});
    const activity=store.read().academicActivities![0];
    await api.editAcademicActivity({id:activity.id,date:'2026-09-28',scope:'one',patch:{cancelled:true}});
    await store.mutate(s=>{s.today='2026-09-15';});
    const revised=timetableRow({id:'revised-image:1:1',start:'10:00',end:'10:50',location:'Science 105'});
    let input={...base,sourceRevision:store.read().revision,meetings:[revised]};
    assert.equal((await api.previewTimetable(input)).actions[0].replaceId,activity.id);
    const commitment=await api.addCommitment({title:'Work shift',category:'work',start:'2026-09-21T14:15:00Z',end:'2026-09-21T15:30:00Z'});
    await assert.rejects(api.confirmTimetable(input),/changed/);
    input={...input,sourceRevision:store.read().revision,meetings:[{...revised,replaceId:activity.id}]};
    assert.match((await api.previewTimetable(input)).conflicts[0],/Work shift/);
    await assert.rejects(api.confirmTimetable(input),/Resolve/);
    await api.removeCommitment({id:commitment.id});
    await api.confirmTimetable({...input,sourceRevision:store.read().revision});
    const state=store.read();
    assert.equal(state.academicActivities?.length,1);
    const timeOn=(date:string)=>academicOccurrences(state,date,date).map(occurrence=>localParts(Date.parse(occurrence.start),state.profile.timezone).minutes);
    assert.deepEqual(timeOn('2026-09-14'),[570]);
    assert.deepEqual(timeOn('2026-09-21'),[600]);
    assert.deepEqual(timeOn('2026-09-28'),[]);
    assert.equal((await api.previewTimetable({...base,sourceRevision:state.revision,meetings:[timetableRow()]})).actions[0].status,'keep');
  });
});

test('locally extracted ICS honors alternate weeks and exclusions and PDF listings keep exact times',async()=>{
  await isolated(async(store,api)=>{
    const zone=store.read().profile.timezone;
    const calendar=['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:alternating','SUMMARY:CHEM 241 L02 Lab',
      `DTSTART;TZID=${zone}:20260831T140000`,`DTEND;TZID=${zone}:20260831T155000`,'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;COUNT=6',
      `EXDATE;TZID=${zone}:20260928T140000`,'LOCATION:Science Building\\, Lab 3','END:VEVENT',
      'BEGIN:VEVENT','UID:irregular','SUMMARY:CHEM 241 Tutorial',`DTSTART;TZID=${zone}:20260919T140000`,`DTEND;TZID=${zone}:20260919T145000`,
      'RRULE:FREQ=MONTHLY;BYDAY=3SA','END:VEVENT','END:VCALENDAR'].join('\r\n');
    const extraction=await api.extractTimetable({filename:'course.ics',base64:Buffer.from(calendar).toString('base64')});
    const [alternating,unsupported]=extraction.meetings;
    assert.deepEqual(alternating.recurrence,{start:'2026-08-31',end:'2026-11-09',interval:2,excluded:['2026-09-28']});
    assert.equal(alternating.location,'Science Building, Lab 3');
    assert.equal(alternating.kind,'lab');
    assert.equal(unsupported.include,false);
    const state=store.read();
    const matchingScreenshot=timetableRow({id:'another-source',code:'CHEM241',kind:'lab',section:'L02',start:'14:00',end:'15:50',location:alternating.location});
    const selection={semesterId:state.semester.id,sourceRevision:state.revision,useSemesterDates:false,meetings:[matchingScreenshot,...extraction.meetings]};
    assert.equal((await api.previewTimetable(selection)).actions.find(action=>action.id===matchingScreenshot.id)?.status,'keep');
    await api.confirmTimetable(selection);
    const dates=academicOccurrences(store.read(),'2026-09-01','2026-12-18').map(occurrence=>occurrence.date);
    assert.deepEqual(dates,['2026-09-14','2026-10-12','2026-10-26','2026-11-09']);
    const pdf=await api.extractTimetable({filename:'list.pdf',base64:positionedPdf([
      {text:'Student meeting schedule'},{text:'ENGL 310 S01 Seminar Monday 09:35 - 10:25'},{text:'Location: Arts 401'},
      {text:'CHEM 241 L02 Lab Wednesday 1:00 PM - 3:00 PM'},{text:'Location: Lab West 12'}
    ])});
    assert.deepEqual(pdf.meetings.map(({code,kind,day,start,end,location})=>({code,kind,day,start,end,location})),[
      {code:'ENGL 310',kind:'seminar',day:1,start:'09:35',end:'10:25',location:'Arts 401'},
      {code:'CHEM 241',kind:'lab',day:3,start:'13:00',end:'15:00',location:'Lab West 12'}
    ]);
    assert.equal((await extractPdfLayout({filename:'scan.pdf',pdfBase64:imageOnlyPdf()},{allowImageOnly:true})).pages,1);
  });
});

test('timetable extraction generalizes across UofT ACORN, Waterloo Quest, Western/Carleton lists, and Windows ICS timezones', async () => {
  const { daysIn, writtenRange, meetingKind, listingMeetings, axisTime } = await import('../server/features/academic/timetableText');
  const { calendarTimetable } = await import('../server/features/academic/timetableIcs');

  // 1. Compact & 2-letter portal day abbreviations
  assert.deepEqual(daysIn('MoWeFr 10:30AM - 11:20AM'), [1, 3, 5]);
  assert.deepEqual(daysIn('TuTh 2:30PM - 3:50PM'), [2, 4]);
  assert.deepEqual(daysIn('MWF 9am - 10am'), [1, 3, 5]);
  assert.deepEqual(daysIn('TR 1:00 - 2:30'), [2, 4]);
  assert.deepEqual(daysIn('M/W/F 10:00 - 11:00'), [1, 3, 5]);

  // 2. Whole-hour AM/PM and daytime disambiguation without AM/PM
  const whole = writtenRange('10am - 12pm');
  assert.equal(whole?.start, 600);
  assert.equal(whole?.end, 720);
  const afternoon = writtenRange('1:00 - 2:30');
  assert.equal(afternoon?.start, 780);
  assert.equal(afternoon?.end, 870);
  const morning = writtenRange('10:00 - 11:00');
  assert.equal(morning?.start, 600);
  assert.equal(morning?.end, 660);

  // 3. Bare hour axis (ACORN / modern calendar grids)
  assert.equal(axisTime('9', true)?.value, 540);
  assert.equal(axisTime('14', true)?.value, 840);
  assert.equal(axisTime('14', true)?.absolute, true);

  // 4. UofT ACORN attached type+section (LEC0101, PRA0201, TUT0101)
  assert.equal(meetingKind('CSC108H1 F\nLEC0101\n10am - 11am'), 'lecture');
  assert.equal(meetingKind('CSC108H1 F\nPRA0201\n2pm - 4pm'), 'lab');
  assert.equal(meetingKind('CSC108H1 F\nTUT0101\n1pm - 2pm'), 'tutorial');

  // 5. Waterloo Quest / PeopleSoft multi-component list view (1 course header -> LEC + TUT lines)
  const questList = [
    'CS 135 - Designing Functional Programs',
    'LEC 001 MoWeFr 10:30AM - 11:20AM MC 2065',
    'TUT 101 Th 1:30PM - 2:20PM MC 4020',
    'MATH 135 - Algebra for Honours Mathematics',
    'LEC 004 TuTh 2:30PM - 3:50PM STC 1012',
  ].join('\n');
  const questRows = listingMeetings(questList, 'quest', 1);
  assert.equal(questRows.length, 6); // 3 CS LEC + 1 CS TUT + 2 MATH LEC
  assert.deepEqual(
    questRows.filter(r => r.code === 'CS 135' && r.kind === 'lecture').map(r => r.day),
    [1, 3, 5]
  );
  const csTut = questRows.find(r => r.code === 'CS 135' && r.kind === 'tutorial');
  assert.equal(csTut?.day, 4);
  assert.equal(csTut?.start, '13:30');
  assert.equal(csTut?.end, '14:20');
  assert.equal(csTut?.location, 'MC 4020');
  assert.equal(questRows.every(r => r.include), true);

  // 6. UofT ACORN / Carleton Central list with 24h times and compact days
  const acornList = [
    'CSC108H1 F LEC0101 MWF 10am - 11am BA 1130',
    'CSC108H1 F PRA0201 Th 14:00 - 16:00 BA 2220',
    'COMP 1405 A Lecture TR 13:05 - 14:25 SA 304',
  ].join('\n');
  const acornRows = listingMeetings(acornList, 'acorn', 1);
  assert.equal(acornRows.filter(r => r.code === 'CSC 108H1' && r.kind === 'lecture').length, 3);
  const pra = acornRows.find(r => r.code === 'CSC 108H1' && r.kind === 'lab');
  assert.equal(pra?.day, 4);
  assert.equal(pra?.start, '14:00');
  assert.equal(pra?.end, '16:00');
  assert.equal(acornRows.filter(r => r.code === 'COMP 1405').length, 2);

  // 7. Windows-timezone Outlook/PeopleSoft ICS export ("Eastern Standard Time" -> America/Toronto)
  const winIcs = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:win-tz-1',
    'SUMMARY:COMPSCI 1026A LEC001',
    'DTSTART;TZID="Eastern Standard Time":20260907T103000',
    'DTEND;TZID="Eastern Standard Time":20260907T112000',
    'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20261204',
    'LOCATION:NS 145',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const icsRes = calendarTimetable(winIcs, 'win', 'America/Toronto');
  assert.equal(icsRes.meetings.length, 3);
  assert.equal(icsRes.meetings.every(m => m.include && m.kind === 'lecture' && m.start === '10:30' && m.end === '11:20'), true);
});
