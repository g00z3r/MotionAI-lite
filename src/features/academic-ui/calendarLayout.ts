import { academicOccurrences } from '../../../shared/academicCalendar';
import type { StudentContext } from '../../../shared/types';
export interface TimedBlock { id:string;title:string;courseId:string;start:number;end:number;kind:string;lane:number;lanes:number }
export function zonedParts(timestamp:string,timezone:string){const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(timestamp)).map(x=>[x.type,x.value]));return {date:`${p.year}-${p.month}-${p.day}`,minute:Number(p.hour)*60+Number(p.minute)};}
export function timedBlocks(s:StudentContext,day:string,showOpportunities=false):TimedBlock[]{
 const items=[...s.sessions.filter(x=>x.mode==='timed').map(x=>{if(x.mode!=='timed')throw new Error('Invalid mode');return {id:x.id,title:x.title,courseId:x.courseId,start:x.start,end:x.end,kind:'Study'};}),...s.commitments.map(x=>({...x,courseId:'',kind:'Commitment'})),...s.assessments.filter(x=>Boolean(x.start&&x.end)).map(x=>({id:x.id,title:x.title,courseId:x.courseId,start:x.start!,end:x.end!,kind:'Assessment'}))];
 items.push(...academicOccurrences(s,day,day).filter(a=>a.confirmed&&!a.optional||showOpportunities&&a.optional).map(a=>({id:a.id,title:a.title,courseId:a.courseId,start:a.start,end:a.end,kind:a.optional?'Opportunity':a.kind})));
 const blocks=items.flatMap(x=>{const start=zonedParts(x.start,s.profile.timezone),end=zonedParts(x.end,s.profile.timezone);if(start.date>day||end.date<day)return [];const from=start.date<day?0:start.minute,to=end.date>day?1440:end.minute;if(to<=from)return [];return [{...x,start:from,end:to,lane:0,lanes:1}];}).sort((a,b)=>a.start-b.start||a.end-b.end);
 let group:TimedBlock[]=[];let groupEnd=0;
 const finish=()=>{const count=Math.max(1,...group.map(x=>x.lane+1));group.forEach(x=>x.lanes=count);group=[];};
 for(const b of blocks){if(b.start>=groupEnd)finish();const occupied=new Set(group.filter(x=>x.end>b.start).map(x=>x.lane));while(occupied.has(b.lane))b.lane++;group.push(b);groupEnd=Math.max(...group.map(x=>x.end));}finish();return blocks;
}
