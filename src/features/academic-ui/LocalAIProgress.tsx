import { useEffect, useState } from 'react';

export function LocalAIProgress({document=false}:{document?:boolean}){
  const [stage,setStage]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    const check=async()=>{try{const r=await fetch('/api/health',{signal:controller.signal});const value=await r.json();setStage(value.ai?.activeTask||'');}catch{}};
    void check();const timer=setInterval(()=>void check(),1500);
    return()=>{controller.abort();clearInterval(timer);};
  },[]);
  const message=document?(stage==='syllabus.metadata'?'Identifying course and instructor details…':stage==='syllabus.assessments'?'Reading assessments and grading relationships…':stage==='syllabus.activities'?'Reading classes, office hours and exceptions…':stage==='document.knowledge'?'Reading requirements, choices and policies…':'Reading and checking the academic document locally…'):stage==='conversation.chat'?'Writing a reply locally…':stage.startsWith('action.')?'Checking the requested change…':'Understanding your request locally…';
  return <p role="status">{message}{document&&<small> Longer outlines can take a few minutes. You can keep using the planner.</small>}</p>;
}
