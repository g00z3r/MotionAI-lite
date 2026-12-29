import { personName } from './syllabusContacts';
import { calendarWeekday } from '../../../shared/academicCalendar';
import type { DraftActivity, StudentContext } from '../../../shared/types';
import { rowEvidence, type PdfRow } from './pdfLayout';
import { datePattern, unannounced, weekdayPatterns, syllabusDates } from './syllabusDates';
import { inferOfficeClockRange } from '../../../shared/courseSource';

export function syllabusWeekdays(text:string):number[]{
  const short=/\b(?:M(?:W(?:F)?|WF)|TTh|TuTh(?:Fr)?|MoWe(?:Fr)?)\b/.exec(text)?.[0];
  if (short) return short==='TTh'?[2,4]:short==='TuThFr'?[2,4,5]:short==='TuTh'?[2,4]:short.endsWith('F')||short.endsWith('Fr')?[1,3,5]:[1,3];
  const labels=[/\bMo\./i,/\bTu(?:\.|\b)/i,/\bWe\./i,/\bTh(?:\.|\b)/i,/\bFr\./i,/\bSa\./i,/\bSu\./i];
  return weekdayPatterns.flatMap((pattern,index)=>pattern.test(text)||labels[index].test(text)?[index+1]:[]);
}

const ranges=/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/gi;
const normalizeClock=(text:string)=>text.replace(/\b\d{4}-\d{2}-\d{2}\b/g,' ').replace(/[–—−]/g,'-').replace(/\b(\d{1,2})h(\d{2})\b/gi,'$1:$2').replace(/\b([ap])\.?m\.?/gi,'$1m');
export function syllabusClock(text:string, officeHours = false):{startTime:string;endTime:string}|null {
  for(const match of normalizeClock(text).matchAll(ranges)){
    const [,left,m1,mer1,right,m2,mer2]=match;
    const h1=Number(left),h2=Number(right),minute1=Number(m1??0),minute2=Number(m2??0);
    if(h1>23||h2>23||minute1>59||minute2>59||mer1&&(h1<1||h1>12)||mer2&&(h2<1||h2>12))continue;
    if (officeHours && !mer1 && !mer2 && h1 > 0 && h2 > 0 && h1 <= 12 && h2 <= 12 && !/^0/.test(left)) {
      const inferred = inferOfficeClockRange(h1, minute1, h2, minute2);
      if (inferred) return inferred;
      continue;
    }
    const explicitMinutes = Boolean(m1 && m2);
    if(!mer1&&!mer2&&h1<=12&&h2<=12&&h1!==0&&h2!==0&&!(explicitMinutes && (left.startsWith('0') || (h1>=8 && h1<h2) || (h1===h2 && minute1<minute2))))continue;
    const values=(hour:number,minutes:number,mer?:string)=>mer?[hour%12*60+minutes+(mer.toLowerCase()==='pm'?720:0)]:(mer1||mer2)&&hour<=12?[hour%12*60+minutes,hour%12*60+minutes+720]:[hour*60+minutes];
    const candidates=values(h1,minute1,mer1).flatMap(start=>values(h2,minute2,mer2).map(end=>({start,end}))).filter(v=>v.start<v.end).sort((a,b)=>(a.end-a.start)-(b.end-b.start));
    const best=candidates[0];if(!best)continue;
    const format=(minutes:number)=>`${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}`;
    return {startTime:format(best.start),endTime:format(best.end)};
  }
  return null;
}

export function meetingWindows(text:string, officeHours = false) {
  const normalized=normalizeClock(text);
  const intervals=[...normalized.matchAll(ranges)].flatMap(match=>{
    const clock=syllabusClock(match[0], officeHours);
    return clock ? [{match,clock}] : [];
  });
  let last=0;
  return intervals.map(({match,clock})=>{
    const scope=normalized.slice(last,match.index);
    last=match.index+match[0].length;
    return {weekdays:syllabusWeekdays(scope),clock};
  });
}

export function extractActivities(rows:PdfRow[],state:StudentContext,parseDates:(text:string)=>ReturnType<typeof syllabusDates>,isCoverRow:(row:PdfRow)=>boolean) {
  const activities:DraftActivity[]=[], handled=new Set<number>();
  const teachingRow=rows.find(r=>/\b(?:teaching period|classes (?:begin|start|run|from)|lectures (?:begin|start|run|from)|course dates)\b/i.test(r.text)&&parseDates(r.text).dates.length===2);
  const firstClass=rows.find(r=>/\b(?:classes|lectures)\s+(?:begin|start)\b/i.test(r.text)&&!meetingWindows(r.text).length&&parseDates(r.text).dates.length===1);
  const lastClass=rows.find(r=>/\b(?:classes|lectures)\s+(?:end|finish)\b/i.test(r.text)&&!meetingWindows(r.text).length&&parseDates(r.text).dates.length===1);
  const teachingBounds=teachingRow?parseDates(teachingRow.text).dates:
    [firstClass&&parseDates(firstClass.text).dates[0],lastClass&&parseDates(lastClass.text).dates[0]];
  let heading='';
  for(let i=0;i<rows.length;i++){
    const row=rows[i],raw=row.text.replace(/\s+/g,' ').trim(),next=rows[i+1];
    if ([teachingRow,firstClass,lastClass].includes(row)&&!meetingWindows(raw).length) continue;
    if(/^(?:office hours|lectures?|tutorials?|lab(?:s|oratories)?|seminars?)\s*:?$/i.test(raw)){heading=raw;continue;}
    if(heading&&row.heading&&row.heading!==heading&&!/^(?:office hours|lectures?|tutorials?|labs?|seminars?)\b/i.test(row.heading))heading='';
    if (/\b(?:lectures?|lecture videos?|modules?)\b.{0,70}\b(?:posted|released|uploaded|made available)\b/i.test(raw) &&
        !/\b(?:live|meet(?:s|ing)?|attendance)\b/i.test(raw)) continue;
    if(/\b(?:reading week|no (?:class(?:es)?|lectures?|tutorials?|seminars?|labs?)|cancel(?:led|lation)|late work|prerequisites?|recorded lectures?|academic integrity)\b/i.test(raw+' '+(row.heading||'')))continue;
    const scope=raw+' '+(heading||row.heading||'');
    const named=/\b(?:office hours|consultation hours|student hours)\b/i.test(scope)?'officeHours':/\breview session\b/i.test(scope)?'review':/\b(?:help session|academic support)\b/i.test(scope)?'help':/\b(?:tutorials?|TUT\s*\d{1,3}|T\d{2,3})\b/i.test(scope)?'tutorial':/\b(?:laborator(?:y|ies)|labs?|practical|LAB\s*\d{1,3}|L\d{2,3})\b/i.test(scope)?'lab':/\bseminars?\b/i.test(scope)?'seminar':/\b(?:lectures?|class meetings?|class times?|LEC\s*\d{1,3}|C\d{2,3})\b/i.test(scope)?'lecture':undefined;
    const cover=!named&&isCoverRow(row)&&!!syllabusWeekdays(raw).length&&!!syllabusClock(raw);
    const kind=named||(cover?'lecture':undefined);
    if(!kind||raw.length>220||/\d\s*%/.test(raw))continue;
    const incompleteClass=/^(?:lectures?|tutorials?|labs?|seminars?)\s*:/i.test(raw)&&/\b(?:hours?|minutes?|per week)\b/i.test(raw);
    if(!incompleteClass&&/\b(?:minutes?|hours?)\b/i.test(raw)&&!syllabusWeekdays(raw).length&&!/\b(?:office|consultation|student) hours\b/i.test(raw))continue;
    const wrapped=next&&row.page===next.page&&next.column===row.column&&row.box.y-next.box.y<28&&(syllabusWeekdays(next.text).length>0||/^days and times/i.test(next.text))&&!syllabusClock(raw,kind==='officeHours');
    const combined=raw+(wrapped?' '+next.text:'');
    const section=combined.match(/\b(?:section\s+([A-Za-z]?\d{1,3}|[A-Z])|((?:LEC|LAB|TUT|[CTL])\s*\d{2,3}))\b(?!\s*%)/i)?.slice(1).find(Boolean);
    const appointment=/\b(?:by appointment|appointment\s+only)\b/i.test(combined);
    const days=syllabusWeekdays(combined), parsed=parseDates(combined), dates=parsed.dates;
    const explicitDate=dates.length===1&&datePattern.test(combined)?dates[0]:undefined;
    const windows=meetingWindows(combined,kind==='officeHours');
    const optional=['officeHours','review','help'].includes(kind)||/\boptional\b/i.test(combined);
    const availabilityElsewhere=kind==='officeHours'&&/\b(?:posted|published|listed|announced)\s+(?:on|in|via)\b/i.test(combined);
    // Do not swallow numbered deliverable deadlines (e.g. "- Lab 1: September 22") that have no weekday or clock time as recurring class activities.
    if (!days.length && !windows.length && /^\s*[-•▪●*]?\s*(?:lab|tutorial|workshop|seminar)\s+\d+\b/i.test(raw)) continue;
    if(!days.length&&!explicitDate&&!appointment&&!unannounced.test(combined)&&!section&&!incompleteClass&&!availabilityElsewhere)continue;
    handled.add(i);
    if(wrapped)handled.add(i+1);
    const allAssigned=windows.length>1&&windows.every(window=>window.weekdays.length);
    const choices=windows.length>1?(allAssigned?windows:[]):windows.map(window=>({...window,weekdays:days.length?days:explicitDate?[calendarWeekday(explicitDate)]:[]}));
    const boundaries=dates.length===2&&/\b(?:from|until|through|to)\b|[–—]/i.test(combined)?dates:optional?[]:teachingBounds;
    const occurrence=explicitDate&&(!days.length||days.includes(calendarWeekday(explicitDate)))?explicitDate:undefined;
    const irregular = /\b(?:most|some|selected)\s+(?:weeks?|Mondays?|Tuesdays?|Wednesdays?|Thursdays?|Fridays?|Saturdays?|Sundays?)\b/i.test(combined);
    const boundsValid=!irregular&&!parsed.options.length&&(dates.length<2||boundaries===dates)&&(!explicitDate||!!occurrence);
    const evidence=[rowEvidence(row),...(wrapped?[rowEvidence(next)]:[]),...(boundaries===teachingBounds?
      (teachingRow?[teachingRow]:[firstClass,lastClass].filter((item):item is PdfRow=>!!item)).map(rowEvidence):[])];
    const role=kind==='officeHours'?combined.match(/^\s*(TA|teaching assistant|instructor|professor)\s+office hours/i)?.[1]:undefined;
    const officePerson=kind==='officeHours'?personName(combined.match(/\boffice hours\s*(?:for|with|[-–—])\s*([^,;:\d]+)/i)?.[1]):undefined;
    const name=kind==='officeHours'?(role?`${/^TA$|teaching assistant/i.test(role)?'TA':'Instructor'} office hours`:'Office hours'):kind.charAt(0).toUpperCase()+kind.slice(1);
    const location=combined.match(/(?:\b(?:in|room|location:)\s+|,\s*)([A-Z]{2,7}\s+[A-Z]?\d[\w-]*)\b/)?.[1];
    const occurrences=choices.length?choices:[undefined];
    for(const choice of occurrences){
      const schedule=choice?.weekdays.length&&boundsValid?{startDate:occurrence??boundaries[0]??state.semester.start,endDate:occurrence??boundaries[1]??state.semester.end,weekdays:choice.weekdays,...choice.clock,
        intervalWeeks:/\b(?:every other week|alternate weeks|biweekly|fortnightly)\b/i.test(combined)?2:undefined}:undefined;
      activities.push({title:`${name}${section?' '+section:''}${kind==='officeHours'&&officePerson?' · '+officePerson:''}${allAssigned?' · '+choice!.weekdays.map(d=>['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][d-1]).join(', '):''}`.slice(0,150),kind,optional,confirmed:false,section,location,person:officePerson,
        appointmentOnly:appointment&&!schedule,schedule,evidence,include:!section,
        quality:{status:section?'selection':schedule?'uncertain':'missing',reasons:[
          ...(windows.length>1&&!allAssigned?['Several different time ranges could not be assigned to weekdays.']:[]),
          ...(!windows.length&&days.length?['Start/end time or AM/PM needs review.']:[]),
          ...(incompleteClass&&!schedule?['The syllabus gives class frequency. Enter the days and times from your timetable.']:[]),
          ...(availabilityElsewhere?['The source says where office hours will be posted.']:[]),
          ...(irregular?['The source describes selected dates without naming them.']:[]),
          ...(appointment?['Appointments are available by arrangement.']:[]),
          ...parsed.reasons,...(schedule&&!occurrence&&(!boundaries[0]||!boundaries[1])?['The semester supplies any teaching dates the syllabus does not state.']:[]),
        ]}});
    }
  }
  for(const activity of activities)if(activity.section){
    const options=new Set(activities.filter(other=>other.kind===activity.kind&&other.section).map(other=>other.section));
    if(options.size===1){activity.include=true;if(activity.quality)activity.quality.status=activity.schedule?'uncertain':'missing';}
  }
  return {activities,handled};
}
