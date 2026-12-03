import { academicOccurrences } from '../../../shared/academicCalendar';
import { zonedParts } from './calendarLayout';
import { HourlyCalendar } from './HourlyCalendar';
import { useState,useRef,type ReactNode } from 'react';
import {useAdaptiveMotion} from './useAdaptiveMotion';
import type { StudentContext } from '../../../shared/types';
const iso=(d:Date)=>d.toISOString().slice(0,10);
const add=(date:string,n:number)=>{const d=new Date(`${date}T12:00:00Z`);d.setUTCDate(d.getUTCDate()+n);return iso(d);};
export function Planner({s,sessionControls}:{s:StudentContext;sessionControls?:ReactNode}){
 const root=useRef<HTMLElement>(null);
 const [showOpportunities,setShowOpportunities]=useState(false);
 const [view,setView]=useState('Weekly');const [selectedDate,setDate]=useState<string|null>(null);
 const date=selectedDate||s.today;
 const d=new Date(`${date}T12:00:00Z`);const monday=add(date,-((d.getUTCDay()+6)%7));
 const monthStart=`${date.slice(0,7)}-01`;const gridStart=add(monthStart,-((new Date(`${monthStart}T12:00:00Z`).getUTCDay()+6)%7));
 const days=view==='Daily'?[date]:Array.from({length:view==='Weekly'?7:42},(_,i)=>add(view==='Weekly'?monday:gridStart,i));
 useAdaptiveMotion(root,JSON.stringify([s.sessions,s.assessments]),view+date);
 function move(n:number){if(view==='Monthly'){const next=new Date(d);next.setUTCMonth(next.getUTCMonth()+n,1);setDate(iso(next));}else setDate(add(date,n*(view==='Weekly'?7:1)));}
 return <section className="calendar" ref={root}><div className="calendar-toolbar"><div className="calendar-date"><h1>{new Intl.DateTimeFormat('en',{month:'long',year:'numeric',timeZone:'UTC'}).format(d)}</h1><div className="calendar-arrows"><button aria-label="Previous dates" onClick={()=>move(-1)}>&larr;</button><button onClick={()=>setDate(null)}>Today</button><button aria-label="Next dates" onClick={()=>move(1)}>&rarr;</button></div></div>{sessionControls}<label><input type="checkbox" checked={showOpportunities} onChange={e=>setShowOpportunities(e.target.checked)}/>Optional opportunities</label><div className="segmented">{['Daily','Weekly','Monthly'].map(v=><button aria-pressed={view===v} className={view===v?'selected':''} onClick={()=>setView(v)} key={v}>{v}</button>)}</div></div>{s.semester.sessional&&<p className="term-dates quiet">Classes {s.semester.start} to {s.semester.sessional.teachingEnd} · Exams {s.semester.sessional.examsStart} to {s.semester.end}</p>}{s.academicExceptions?.filter(e=>!e.courseId&&e.startDate<=days[days.length-1]&&e.endDate>=days[0]).map(e=><p className="term-dates quiet" key={e.id}>{e.title} · {e.startDate}{e.endDate===e.startDate?"":` to ${e.endDate}`}</p>)}{view==='Weekly'?<HourlyCalendar s={s} days={days} showOpportunities={showOpportunities}/>:<div className={`calendar-grid ${view.toLowerCase()}`}>{days.map(day=>{
 const outside=day<s.semester.start||day>s.semester.end;
 const academic=academicOccurrences(s,day,day).filter(a=>a.confirmed&&!a.optional||showOpportunities&&a.optional).map(a=>({id:a.id,title:a.title,courseId:a.courseId,detail:`${String(Math.floor(zonedParts(a.start,s.profile.timezone).minute/60)).padStart(2,'0')}:${String(zonedParts(a.start,s.profile.timezone).minute%60).padStart(2,'0')} · ${a.location||''}`,type:a.optional?'Opportunity':a.kind}));
 const events=[...academic,...s.sessions.filter(x=>x.date===day).map(x=>({id:x.id,title:x.title,courseId:x.courseId,detail:x.mode==='timed'?`${x.start.slice(11,16)} - ${x.end.slice(11,16)}`:`Flexible / ${x.durationMinutes} min`,type:'Study'})),...s.assessments.filter(x=>x.dueDate===day).map(x=>({id:x.id,title:x.title,courseId:x.courseId,detail:`${x.weightPercent}% of grade`,type:'Deadline'})),...s.commitments.filter(x=>x.start.slice(0,10)<=day&&x.end.slice(0,10)>=day).map(x=>({id:x.id,title:x.title,courseId:'',detail:x.start.slice(11,16),type:'Commitment'}))];
 return <div className={`calendar-column ${day===s.today?'is-today':''} ${outside?'outside-term':''}`} key={day}><button className="day-heading" onClick={()=>{setDate(day);setView('Daily');}}><span>{new Intl.DateTimeFormat('en',{weekday:'short',timeZone:'UTC'}).format(new Date(`${day}T12:00Z`))}</span><strong>{Number(day.slice(-2))}</strong></button>{outside?<span className="quiet">Outside term</span>:<div className="day-events">{events.map(x=>{const c=s.courses.find(c=>c.id===x.courseId);return <article data-motion-id={`${x.type}:${x.id}`} data-motion-version={JSON.stringify(x)} className={`calendar-event ${x.type==='Deadline'?'deadline':''}`} style={{borderLeftColor:c?.color||'#aaa'}} key={`${x.type}-${x.id}`}><small>{x.type} {c?.code}</small><strong>{x.title}</strong><span>{x.detail}</span></article>;})}{!events.length&&view==='Daily'&&<p className="quiet">No tasks scheduled.</p>}</div>}</div>;
 })}</div>}</section>;
}
