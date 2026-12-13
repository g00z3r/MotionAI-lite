import type { ActivitySchedule, StudentContext } from '../../../shared/types';

export const classWeekdays = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];

export function RecurrenceFields({schedule,onChange,semester}:{
  schedule:ActivitySchedule;
  onChange:(schedule:ActivitySchedule)=>void;
  semester?:StudentContext['semester'];
}){
  return <>
    <div className="form-grid">
      {(['startDate','endDate','startTime','endTime'] as const).map(field=>{
        const isDate=field.endsWith('Date');
        return <label key={field}>{{startDate:'First date',endDate:'Last date',startTime:'Start time',endTime:'End time'}[field]}
          <input required type={isDate?'date':'time'} min={isDate?semester?.start:undefined} max={isDate?semester?.end:undefined}
            value={schedule[field]} onChange={event=>onChange({...schedule,[field]:event.target.value})}/>
        </label>;
      })}
      <label>Repeat every (weeks)<input type="number" required min={1} max={16} value={schedule.intervalWeeks??1}
        onChange={event=>onChange({...schedule,intervalWeeks:Number(event.target.value)})}/></label>
    </div>
    <div className="weekday-choices" role="group" aria-label="Class weekdays">
      {classWeekdays.map((day,index)=>{
        const weekday=index+1;
        return <label key={day}><input type="checkbox" checked={schedule.weekdays.includes(weekday)}
          onChange={event=>onChange({...schedule,weekdays:event.target.checked
            ?[...schedule.weekdays,weekday].sort((a,b)=>a-b):schedule.weekdays.filter(value=>value!==weekday)})}/>{day}</label>;
      })}
    </div>
  </>;
}
