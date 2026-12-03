import { setAcademicClock } from '../../api';
import { localParts } from '../../../shared/calendarTime';
import type { AcademicTime } from '../../../shared/types';

export function ClockControls({clock, busy, run}: {clock:AcademicTime;busy:boolean;run:(work:()=>Promise<unknown>)=>void}) {
  if (!clock.adjustable) return null;
  if (clock.mode === 'real') return <div className="workspace-status"><span>Real time</span><button className="secondary" disabled={busy} onClick={()=>run(()=>setAcademicClock({mode:'simulation'}))}>Resume simulation</button></div>;
  const {date, minutes} = localParts(Date.parse(clock.instant), clock.zone);
  const time = `${String(Math.floor(minutes / 60)).padStart(2,'0')}:${String(minutes % 60).padStart(2,'0')}`;
  return <form className="workspace-status simulation-clock" key={clock.key} onSubmit={event=>{
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    run(()=>setAcademicClock({mode:'simulation',date:String(values.get('date')),time:String(values.get('time'))}));
  }}>
    <strong>Simulation · fictional student</strong><span>{date} {time} · {clock.zone}</span>
    <input name="date" type="date" aria-label="Simulated date" defaultValue={date} required />
    <input name="time" type="time" aria-label="Simulated time" defaultValue={time} required />
    <button disabled={busy}>Set clock</button>
    <button type="button" className="secondary" disabled={busy} onClick={()=>run(()=>setAcademicClock({mode:'real'}))}>Use real time</button>
  </form>;
}
