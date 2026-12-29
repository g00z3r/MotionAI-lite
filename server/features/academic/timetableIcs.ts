import { calendarDay, calendarWeekday } from '../../../shared/academicCalendar';
import { instant, localParts } from '../../../shared/calendarTime';
import type { TimetableExtraction } from '../../../shared/timetable';
import { clock, meetingFromText } from './timetableText';

const dayKeys = ['MO','TU','WE','TH','FR','SA','SU'];
const unescape = (value: string) => value.replace(/\\([nN,;\\])/g,(_,letter:string)=>letter.toLowerCase()==='n'?'\n':letter);
const field = (lines: string[], key: string) => lines.flatMap(line=>{
  const split=line.indexOf(':');
  if (split<0) return [];
  const [name,...params]=line.slice(0,split).split(';');
  return name.toUpperCase()===key ? [{ params, value:line.slice(split+1) }] : [];
});
type Property = ReturnType<typeof field>[number];

const windowsTimezones: Record<string, string> = {
  'eastern standard time': 'America/Toronto',
  'us/eastern': 'America/Toronto',
  'canada/eastern': 'America/Toronto',
  'america/new_york': 'America/Toronto',
  'central standard time': 'America/Winnipeg',
  'canada/central': 'America/Winnipeg',
  'mountain standard time': 'America/Edmonton',
  'canada/mountain': 'America/Edmonton',
  'pacific standard time': 'America/Vancouver',
  'canada/pacific': 'America/Vancouver',
  'atlantic standard time': 'America/Halifax',
  'canada/atlantic': 'America/Halifax',
};
function normalizeIcsZone(raw: string | undefined, fallback: string) {
  if (!raw) return fallback;
  const cleaned = raw.replace(/^"|"$/g, '').trim();
  return windowsTimezones[cleaned.toLowerCase()] ?? cleaned;
}

function eventTime(property: Property | undefined, zone: string) {
  const match=property?.value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (!match) return;
  const [,year,month,day,hour,min,second,utc]=match;
  const date=`${year}-${month}-${day}`;
  if (+hour>23 || +min>59 || +second!==0 || !Number.isFinite(Date.parse(date)) || calendarDay(date,0)!==date) return;
  const minutes=+hour*60 + +min;
  const rawZone = utc ? 'UTC' : property?.params.find(param=>/^TZID=/i.test(param))?.slice(5);
  const sourceZone = utc ? 'UTC' : normalizeIcsZone(rawZone, zone);
  try {
    const timestamp=instant(date,minutes,sourceZone);
    return { ...localParts(timestamp,zone), timestamp, sourceZone };
  } catch { return; }
}

export function calendarTimetable(text: string, id: string, zone: string): TimetableExtraction {
  const warnings: string[] = [];
  const meetings: TimetableExtraction['meetings'] = [];
  const events=[...text.replace(/\r?\n[ \t]/g,'').matchAll(/^BEGIN:VEVENT\s*\r?\n([\s\S]*?)^END:VEVENT\s*$/gmi)];
  const overrides=new Set(events.flatMap(event=>{
    const lines=event[1].split(/\r?\n/);
    const uid=field(lines,'UID')[0]?.value;
    return uid && field(lines,'RECURRENCE-ID').length ? [uid] : [];
  }));
  for (const [index,event] of events.slice(0,300).entries()) {
    const lines=event[1].split(/\r?\n/);
    if (field(lines,'RECURRENCE-ID').length || field(lines,'STATUS')[0]?.value.toUpperCase()==='CANCELLED') continue;
    const summary=unescape(field(lines,'SUMMARY')[0]?.value||'');
    const location=unescape(field(lines,'LOCATION')[0]?.value||'').slice(0,300);
    const start=eventTime(field(lines,'DTSTART')[0],zone);
    const duration=field(lines,'DURATION')[0]?.value.match(/^PT(?:(\d+)H)?(?:(\d+)M)?$/i);
    let end=eventTime(field(lines,'DTEND')[0],zone);
    if (start && !end && duration) end={...start,...localParts(start.timestamp+(+(duration[1]||0)*60 + +(duration[2]||0))*60000,zone)};
    const rules=field(lines,'RRULE');
    const rule: Record<string,string|undefined>=Object.fromEntries((rules[0]?.value||'').toUpperCase().split(';').filter(Boolean).map(value=>value.split('=')));
    const interval=+(rule.INTERVAL||1);
    const recurrenceDays=rule.BYDAY?.split(',').map(value=>dayKeys.indexOf(value)+1) || (start ? [calendarWeekday(start.date)] : []);
    const until=rule.UNTIL?.match(/^(\d{4})(\d{2})(\d{2})$/);
    const untilTime=rule.UNTIL ? eventTime({...field(lines,'DTSTART')[0],value:rule.UNTIL},zone) : undefined;
    const last=until ? `${until[1]}-${until[2]}-${until[3]}` : untilTime?.date;
    const count=rule.COUNT ? +rule.COUNT : undefined;
    const uid=field(lines,'UID')[0]?.value;
    const excludedFields=field(lines,'EXDATE').flatMap(property=>property.value.split(',').map(value=>eventTime({...property,value},zone)));
    const unsupported=rules.length>1 || (rules.length && (rule.FREQ!=='WEEKLY' || Object.keys(rule).some(key=>!['FREQ','INTERVAL','BYDAY','UNTIL','COUNT','WKST'].includes(key)) ||
      (rule.WKST && rule.WKST!=='MO' && interval!==1) || !Number.isInteger(interval) || interval<1 || interval>16 || recurrenceDays.includes(0) ||
      (rule.UNTIL && !last) || (count!==undefined && (!Number.isInteger(count) || count<1 || count>300 || !!last)) ||
      start?.sourceZone!==zone || end?.sourceZone!==zone)) || field(lines,'RDATE').length || (uid && overrides.has(uid)) || excludedFields.some(value=>!value);
    const base=meetingFromText(`${id}:1:event${index}`,summary,{page:1,text:[summary,location].filter(Boolean).join('\n').slice(0,6000),method:'row',locator:`Calendar event ${index+1}`});
    if (!base.code && !base.delivery) { warnings.push('A calendar item without a recognizable academic course was skipped.'); continue; }
    base.location=location || undefined;
    base.issues=base.issues.filter(issue=>!issue.includes('time range') && !issue.includes('day heading'));
    if (!start || !end || start.date!==end.date || start.minutes>=end.minutes) base.issues.push('This calendar item lacks a supported same-day time window.');
    if (unsupported) base.issues.push('This calendar item has a recurrence or time zone that needs manual review.');
    if (!start || !end || base.issues.length) { meetings.push({...base,include:false}); continue; }
    let endDate=rules.length ? last : start.date;
    if (count) {
      let remaining=count;
      for (let i=0; i<=300*7*interval; i++) {
        const date=calendarDay(start.date,i);
        const week=Math.floor((i+calendarWeekday(start.date)-1)/7);
        if (week%interval===0 && recurrenceDays.includes(calendarWeekday(date)) && --remaining===0) { endDate=date; break; }
      }
    }
    // When UNTIL is a timestamp, a meeting after that timestamp on its last
    // day is outside the series even though its local date matches.
    if (untilTime && endDate && start.minutes>untilTime.minutes) endDate=calendarDay(endDate,-1);
    for (const day of new Set(recurrenceDays)) {
      const excluded=excludedFields.flatMap(value=>value?.minutes===start.minutes ? [value.date] : []);
      meetings.push({...base,id:`${base.id}:${day}`,day,start:clock(start.minutes),end:clock(end.minutes),timing:'written',include:true,
        recurrence:{start:start.date,end:endDate,interval,excluded:[...new Set(excluded)].sort()}});
    }
  }
  if (events.length>300) warnings.push('Only the first 300 calendar items were examined.');
  if (!events.length) warnings.push('No events were found in this calendar file.');
  return {meetings,warnings:[...new Set(warnings)]};
}
