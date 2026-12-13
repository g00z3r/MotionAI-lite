import { useId, useState } from 'react';
import type { Availability } from '../../../shared/types';
import { availabilityClock } from '../../../shared/availabilityTime';

const weekdays = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const choices = Array.from({length:96},(_,i)=>{
  const hour=Math.floor(i/4), minute=String(i%4*15).padStart(2,'0');
  return {value:String(hour).padStart(2,'0')+':'+minute,label:`${hour%12||12}:${minute} ${hour<12?'AM':'PM'}`};
});

export function AvailabilityEditor({windows,onChange}:{windows:Availability[];onChange:(windows:Availability[])=>void}) {
  const list=useId();
  const [from,setFrom]=useState(1),[days,setDays]=useState<number[]>([]),[mode,setMode]=useState<'add'|'replace'>('replace');
  const [note,setNote]=useState('');
  function copy() {
    const destinations=days.filter(day=>day!==from);
    const source=windows.filter(window=>window.weekday===from);
    if (!source.length&&mode==='add') return;
    onChange([...windows.filter(window=>mode==='add'||!destinations.includes(window.weekday)),
      ...destinations.flatMap(day=>source.map(window=>({...window,id:crypto.randomUUID(),weekday:day})))]);
    setNote(`${source.length?mode==='add'?'Added windows to':'Replaced windows on':'Set rest days on'} ${destinations.map(day=>weekdays[day-1]).join(', ')}.`);
  }
  const edit=(id:string,key:'startTime'|'endTime',value:string)=>onChange(windows.map(window=>window.id===id?{...window,[key]:value}:window));
  return <section className="card"><h2>Weekly study availability</h2>
    <p>Enter 1900, 19:00 or 7:00 PM, or choose a time from the suggestions. A day with no windows is a rest day.</p>
    <datalist id={list}>{choices.map(item=><option value={item.value} key={item.value} label={item.label}/>)}</datalist>
    {weekdays.map((day,i)=><div className="availability-row" key={day}>
      <strong>{day}</strong>
      <div>{windows.filter(window=>window.weekday===i+1).map((window,index)=><div className="time-range" key={window.id}>
        {(['startTime','endTime'] as const).map(key=><label key={key}>{key==='startTime'?'From':'To'}<input type="text" required list={list} aria-label={`${day} ${key==='startTime'?'start':'end'} ${index+1}`} value={window[key]}
          onChange={e=>edit(window.id,key,e.target.value)} onBlur={e=>{const time=availabilityClock(e.target.value,key==='endTime');if(time&&time!==window[key])edit(window.id,key,time==='24:00'?'00:00':time);}}/></label>)}
        <button type="button" className="text-button" onClick={()=>onChange([...windows,{...window,id:crypto.randomUUID()}])}>Duplicate window</button>
        <button type="button" className="text-button" onClick={()=>onChange(windows.filter(row=>row.id!==window.id))}>Remove</button>
      </div>)}</div>
      <button type="button" className="secondary" onClick={()=>onChange([...windows,{id:crypto.randomUUID(),weekday:i+1,startTime:'18:00',endTime:'20:00'}])}>Add window</button>
    </div>)}
    <fieldset><legend>Copy availability</legend>
      <label>Copy from<select value={from} onChange={e=>setFrom(Number(e.target.value))}>{weekdays.map((day,i)=><option key={day} value={i+1}>{day}</option>)}</select></label>
      <div className="syllabus-actions">
        <button type="button" className="text-button" onClick={()=>setDays([1,2,3,4,5])}>Select weekdays</button>
        <button type="button" className="text-button" onClick={()=>setDays([1,2,3,4,5,6,7])}>Select all days</button>
      </div>
      <div className="weekday-choices">{weekdays.map((day,i)=><label key={day}><input type="checkbox" disabled={from===i+1} checked={from!==i+1&&days.includes(i+1)} onChange={e=>setDays(e.target.checked?[...days,i+1]:days.filter(value=>value!==i+1))}/>{day}</label>)}</div>
      <label>Copy method<select value={mode} onChange={e=>setMode(e.target.value as typeof mode)}><option value="replace">Replace existing windows</option><option value="add">Add to existing windows</option></select></label>
      <button type="button" disabled={!days.some(day=>day!==from)||mode==='add'&&!windows.some(window=>window.weekday===from)} onClick={copy}>Copy to selected days</button>
      {note&&<p role="status">{note}</p>}
    </fieldset>
  </section>;
}
