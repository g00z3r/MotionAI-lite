import { useState } from 'react';
import type { Availability, ClassGapStudy } from '../../../shared/types';
import { availabilityClock } from '../../../shared/availabilityTime';
import { clockMinute } from './workspaceDates';

const weekdays = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const hours = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const twoDigits = (value: number) => String(value).padStart(2, '0');
const minutes = Array.from({ length: 60 }, (_, minute) => twoDigits(minute));

function TimePicker({ label, name, value, onChange }: {
  label: 'From' | 'To'; name: string; value: string; onChange: (value: string) => void;
}) {
  const [clockHour, minute] = (availabilityClock(value, label === 'To') ?? '').split(':');
  const hour = Number(clockHour) % 12 || 12;
  const period = Number(clockHour) % 24 >= 12 ? 'PM' : 'AM';

  function selectTime(nextHour: number, nextMinute: string, nextPeriod: string) {
    const hour24 = nextHour % 12 + (nextPeriod === 'PM' ? 12 : 0);
    onChange(`${twoDigits(hour24)}:${nextMinute}`);
  }

  return <fieldset className="availability-time" aria-label={name}>
    <legend>{label}</legend>
    <div className="availability-time-fields">
      <select aria-label={`${name} hour`} required value={clockHour ? hour : ''}
        onChange={e => selectTime(Number(e.target.value), minute ?? '00', period)}>
        <option value="" disabled>Hour</option>
        {hours.map(option => <option key={option}>{option}</option>)}
      </select>
      <select aria-label={`${name} minute`} required value={minute ?? ''}
        onChange={e => selectTime(hour, e.target.value, period)}>
        <option value="" disabled>Min</option>
        <optgroup label="Quarter hours">
          {minutes.filter((_, index) => index % 15 === 0).map(option => <option key={option}>{option}</option>)}
        </optgroup>
        <optgroup label="Other minutes">
          {minutes.filter((_, index) => index % 15 !== 0).map(option => <option key={option}>{option}</option>)}
        </optgroup>
      </select>
      <select aria-label={`${name} AM or PM`} required value={clockHour ? period : ''}
        onChange={e => selectTime(hour, minute ?? '00', e.target.value)}>
        <option value="" disabled>AM/PM</option>
        <option>AM</option><option>PM</option>
      </select>
    </div>
  </fieldset>;
}

export function AvailabilityEditor({windows,onChange,classGapStudy,onGapChange}:{
  windows:Availability[];onChange:(windows:Availability[])=>void;
  classGapStudy?:ClassGapStudy;onGapChange:(setting:ClassGapStudy)=>void;
}) {
  const [from,setFrom]=useState(1),[days,setDays]=useState<number[]>([]),[mode,setMode]=useState<'add'|'replace'>('replace');
  const [note,setNote]=useState('');
  const manualDays = [...new Set(windows.map(window=>window.weekday))];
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
    <p>Blank days are free unless you use class gaps that day. A window ending at 12:00 AM runs to the end of that day.</p>
    <details className="workspace-disclosure">
      <summary>Study between classes{classGapStudy?.enabled && ' · On'}</summary>
      <label className="check"><input type="checkbox" checked={classGapStudy?.enabled ?? false} onChange={e=>onGapChange({...classGapStudy,enabled:e.target.checked})}/>Use gaps between confirmed classes</label>
      <p>Study can fill gaps of at least 30 minutes, with 15 minutes to get to or from class.</p>
      {classGapStudy?.enabled&&<>
        <label>Use class gaps on<select value={classGapStudy.weekdays?'selected':'manual'} onChange={e=>onGapChange({enabled:true,weekdays:e.target.value==='selected'?manualDays:undefined})}>
          <option value="manual">Days with manual study windows</option>
          <option value="selected">Selected days</option>
        </select></label>
        {classGapStudy.weekdays&&<div className="weekday-choices">{weekdays.map((day,i)=><label key={day}>
          <input type="checkbox" checked={classGapStudy.weekdays?.includes(i+1)} onChange={e=>{
            const selected=classGapStudy.weekdays ?? [];
            onGapChange({enabled:true,weekdays:e.target.checked?[...selected,i+1]:selected.filter(value=>value!==i+1)});
          }}/>{day}
        </label>)}</div>}
      </>}
    </details>
    {weekdays.map((day,i)=>{
      const dayWindows=windows.filter(window=>window.weekday===i+1);
      return <div className="availability-row" key={day}>
      <div className="availability-visual"><strong>{day}</strong>
        {!dayWindows.length && <span>No hours set</span>}
        {dayWindows.length>0 && <div className="availability-preview" aria-hidden="true">{dayWindows.map(window=>{
          const start=availabilityClock(window.startTime),end=availabilityClock(window.endTime,true);
          if(!start||!end||end<=start)return null;
          return <i key={window.id} style={{left:clockMinute(start)/14.4+'%',width:(clockMinute(end)-clockMinute(start))/14.4+'%'}}/>;
        })}</div>}
      </div>
      <div>{dayWindows.map((window,index)=><div className="time-range" key={window.id}>
        <TimePicker label="From" name={`${day} start ${index + 1}`} value={window.startTime}
          onChange={value => edit(window.id, 'startTime', value)}/>
        <TimePicker label="To" name={`${day} end ${index + 1}`} value={window.endTime}
          onChange={value => edit(window.id, 'endTime', value)}/>
        <button type="button" className="text-button" onClick={()=>onChange([...windows,{...window,id:crypto.randomUUID()}])}>Duplicate window</button>
        <button type="button" className="text-button" onClick={()=>onChange(windows.filter(row=>row.id!==window.id))}>Remove</button>
      </div>)}</div>
      <button type="button" className="secondary" onClick={()=>onChange([...windows,{id:crypto.randomUUID(),weekday:i+1,startTime:'18:00',endTime:'20:00'}])}>Add window</button>
    </div>;})}
    <details className="workspace-disclosure"><summary>Copy hours between days</summary>
      <label>Copy from<select value={from} onChange={e=>setFrom(Number(e.target.value))}>{weekdays.map((day,i)=><option key={day} value={i+1}>{day}</option>)}</select></label>
      <div className="syllabus-actions">
        <button type="button" className="text-button" onClick={()=>setDays([1,2,3,4,5])}>Select weekdays</button>
        <button type="button" className="text-button" onClick={()=>setDays([1,2,3,4,5,6,7])}>Select all days</button>
      </div>
      <div className="weekday-choices">{weekdays.map((day,i)=><label key={day}><input type="checkbox" disabled={from===i+1} checked={from!==i+1&&days.includes(i+1)} onChange={e=>setDays(e.target.checked?[...days,i+1]:days.filter(value=>value!==i+1))}/>{day}</label>)}</div>
      <label>Copy method<select value={mode} onChange={e=>setMode(e.target.value as typeof mode)}><option value="replace">Replace existing windows</option><option value="add">Add to existing windows</option></select></label>
      <button type="button" disabled={!days.some(day=>day!==from)||mode==='add'&&!windows.some(window=>window.weekday===from)} onClick={copy}>Copy to selected days</button>
      {note&&<p role="status">{note}</p>}
    </details>
  </section>;
}
