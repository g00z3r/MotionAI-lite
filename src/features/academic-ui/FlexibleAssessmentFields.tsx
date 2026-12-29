import { WorkspaceDateField } from './WorkspaceDateField';
import { useState } from 'react';
import type { FlexibleAssessment } from '../../../shared/types';

export function FlexibleAssessmentFields({value,onChange}:{value:FlexibleAssessment;onChange:(value:FlexibleAssessment)=>void}) {
  const [milestone,setMilestone]=useState(value.milestone?.before||'');
  const [minimum,setMinimum]=useState(value.milestone?.count||1);
  return <fieldset><legend>Flexible completion</legend>
    <div className="form-grid">
      <label>Completion count<input type="number" min={1} max={150} value={value.count??''} onChange={e=>onChange({...value,count:e.target.value?Number(e.target.value):undefined})}/></label>
      <label>Weight per completed item (%)<input type="number" min={0} max={100} step="any" value={value.itemWeight??''} onChange={e=>onChange({...value,itemWeight:e.target.value?Number(e.target.value):undefined})}/></label>
      <label>Opportunity frequency<select value={value.cadence||''} onChange={e=>onChange({...value,cadence:e.target.value?'weekly':undefined})}>
        <option value="">Unspecified</option><option value="weekly">Weekly opportunities</option>
      </select></label>
      <label>Window opens<WorkspaceDateField type="date" value={value.opens||''} onChange={e=>onChange({...value,opens:e.target.value||undefined})}/></label>
      <label>Window closes<WorkspaceDateField type="date" value={value.closes||''} onChange={e=>onChange({...value,closes:e.target.value||undefined})}/></label>
      <label>Interim minimum<input type="number" min={1} max={150} value={minimum} onChange={e=>{const count=Number(e.target.value);setMinimum(count);if(milestone)onChange({...value,milestone:{count,before:milestone}});}}/></label>
      <label>Complete interim minimum before<WorkspaceDateField type="date" value={milestone} onChange={e=>{const before=e.target.value;setMilestone(before);onChange({...value,milestone:before?{count:minimum,before}:undefined});}}/></label>
    </div>
    <label>Notes<input maxLength={2000} value={value.notes||''} onChange={e=>onChange({...value,notes:e.target.value||undefined})}/></label>
  </fieldset>;
}
