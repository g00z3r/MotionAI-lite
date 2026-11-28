import {useEffect,useRef,useState} from 'react';
import type {ApplicationServices} from '../../../shared/services';
import type {StudentContext} from '../../../shared/types';

export interface Recognition {
 continuous:boolean; interimResults:boolean; lang:string;
 onresult:((e:{results:ArrayLike<{isFinal:boolean;0:{transcript:string}}>})=>void)|null;
 onerror:((e:{error:string})=>void)|null; onend:(()=>void)|null;
 start():void; stop():void; abort():void;
}
type SpeechWindow=Window & {SpeechRecognition?:new()=>Recognition;webkitSpeechRecognition?:new()=>Recognition};

// Each recording owns its listeners and builds text only from that recording's results.
export function bindRecognition(rec:Recognition, callbacks:{text:(text:string)=>void;end:()=>void;error:(error:string)=>void}){
 let active=true;
 rec.onresult=e=>{
  if(!active)return;
  const final:string[]=[];const interim:string[]=[];
  Array.from(e.results).forEach(result=>(result.isFinal?final:interim).push(result[0].transcript.trim()));
  callbacks.text([...final,...interim].filter(Boolean).join(' '));
 };
 rec.onend=()=>{if(active)callbacks.end();};
 rec.onerror=e=>{if(active)callbacks.error(e.error);};
 return ()=>{active=false;rec.onresult=null;rec.onend=null;rec.onerror=null;rec.abort();};
}
interface CommandResult {
 message?:string; briefing?:{text:string};
 schedule?:{proposalId:string;needsApproval:boolean;message:string;unscheduledMinutes:number};
 deadlines?:{course:string;title:string;dueDate:string}[];
 sessions?:{course:string;title:string;when:string;durationMinutes:number}[];
}
function responseText(result:CommandResult){
 if(result.message)return result.message;
 if(result.briefing)return result.briefing.text;
 if(result.deadlines)return result.deadlines.length?result.deadlines.map(d=>`${d.course}: ${d.title} - due ${d.dueDate}`).join('\n'):'No assignment deadlines in this date range.';
 if(result.sessions)return result.sessions.map(s=>`${s.course}: ${s.title}, ${s.when} (${s.durationMinutes} min)`).join('\n')||'No sessions planned.';
 return 'Command completed.';
}
// Confirmation here is a UI safeguard; tool selection and all writes still use the existing endpoint.
function isReadOnlyCommand(text:string){
 return /^(what\b|show\b|morning\b|briefing\b|upcoming\b|evening check.?in\b|check.?in$)/i.test(text)&&!/(approve|apply|adjust|reschedule|replan|got |scored |studied|missed|struggling|can't|cannot)/i.test(text);
}
export function VoiceExperience({context,services,run,busy,onClose,active=true}:{context:StudentContext;services:ApplicationServices;run:(work:()=>Promise<unknown>)=>void;busy:boolean;onClose:()=>void;active?:boolean}){
 const [listening,setListening]=useState(false);const [starting,setStarting]=useState(false);
 const [text,setText]=useState('');const [status,setStatus]=useState('Ready');const [level,setLevel]=useState(0);
 const [editorOpen,setEditorOpen]=useState(false);const [responseOpen,setResponseOpen]=useState(false);
 const [processing,setProcessing]=useState(false);const [reply,setReply]=useState('');const [error,setError]=useState('');
 const [confirmation,setConfirmation]=useState<string|null>(null);const [proposalId,setProposalId]=useState<string|null>(null);
 const conversationId=useRef(crypto.randomUUID());const recognition=useRef<Recognition|null>(null);const detach=useRef<(()=>void)|null>(null);
 const stream=useRef<MediaStream|null>(null);const audio=useRef<AudioContext|null>(null);const frame=useRef(0);
 const alive=useRef(true);const epoch=useRef(0);const startingRef=useRef(false);const processingRef=useRef(false);
 function release(){cancelAnimationFrame(frame.current);stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;void audio.current?.close().catch(()=>{});audio.current=null;}
 function endRecording(message='Stopped'){
  epoch.current++;detach.current?.();detach.current=null;recognition.current=null;startingRef.current=false;release();
  if(alive.current){setLevel(0);setListening(false);setStarting(false);setStatus(message);}
 }
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;endRecording();};},[]);
 useEffect(()=>{if(!active)endRecording();},[active]);
 async function start(){
  if(startingRef.current||recognition.current||processingRef.current)return;
  endRecording();setText('');setEditorOpen(true);
  const Constructor=(window as SpeechWindow).SpeechRecognition||(window as SpeechWindow).webkitSpeechRecognition;
  if(!Constructor){setStatus('Speech unavailable - type above');return;}
  const attempt=++epoch.current;startingRef.current=true;setStarting(true);setStatus('Connecting microphone...');
  try{
   const media=await navigator.mediaDevices.getUserMedia({audio:true});
   if(!alive.current||attempt!==epoch.current){media.getTracks().forEach(t=>t.stop());return;}
   stream.current=media;const ac=new AudioContext();audio.current=ac;await ac.resume();
   if(!alive.current||attempt!==epoch.current){media.getTracks().forEach(t=>t.stop());void ac.close().catch(()=>{});return;}
   const analyser=ac.createAnalyser();analyser.fftSize=256;ac.createMediaStreamSource(media).connect(analyser);const samples=new Uint8Array(analyser.fftSize);
   const tick=()=>{if(attempt!==epoch.current)return;analyser.getByteTimeDomainData(samples);const rms=Math.sqrt(samples.reduce((n,v)=>n+((v-128)/128)**2,0)/samples.length);setLevel(Math.min(1,rms*8));frame.current=requestAnimationFrame(tick);};tick();
   const rec=new Constructor();recognition.current=rec;rec.lang='en-CA';rec.continuous=true;rec.interimResults=true;
   detach.current=bindRecognition(rec,{text:words=>{if(alive.current&&attempt===epoch.current)setText(words);},error:reason=>endRecording(`Microphone: ${reason}`),end:()=>endRecording('Stopped')});
   rec.start();startingRef.current=false;setStarting(false);setListening(true);setStatus('Listening');
  }catch(e){if(alive.current&&attempt===epoch.current)endRecording(e instanceof Error?e.message:'Microphone unavailable');}
 }
 function perform(work:()=>Promise<CommandResult>){
  if(processingRef.current)return;
  processingRef.current=true;setProcessing(true);setError('');setReply('');setConfirmation(null);setProposalId(null);setResponseOpen(true);
  run(async()=>{
   try{const result=await work();if(alive.current){setReply(responseText(result));setProposalId(result.schedule?.needsApproval?result.schedule.proposalId:null);}}
   catch(e){if(alive.current)setError(e instanceof Error?e.message:'Command failed. Please try again.');throw e;}
   finally{processingRef.current=false;if(alive.current)setProcessing(false);}
  });
 }
 function send(command:string){
  perform(async()=>{
   const response=await fetch('/api/voice/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:command,conversationId:conversationId.current,semesterId:context.semester.id})});
   const body=await response.json();if(!response.ok)throw new Error(body.error?.message||'Command failed.');return body.data as CommandResult;
  });
 }
 function submit(){
  const command=text.trim();if(!command||busy||processingRef.current)return;
  setResponseOpen(true);setError('');setReply('');setProposalId(null);
  if(isReadOnlyCommand(command))send(command);else setConfirmation(command);
 }
 function approve(){
  if(!proposalId)return;const id=proposalId;
  perform(async()=>{await services.applyScheduleChanges({proposalId:id,approved:true});return {message:'Schedule approved. Your calendar is updated.'};});
 }
 const pending=processing||busy;
 return <>
  <section hidden={!editorOpen} className="voice-window voice-transcript" aria-label="Transcript editor">
   <div className="voice-window-heading"><strong>Your words</strong><button className="voice-close" aria-label="Close transcript editor" onClick={()=>{endRecording();setEditorOpen(false);}}>×</button></div>
   <textarea aria-label="Command transcript" placeholder="Speak or type a command..." value={text} onChange={e=>{if(listening||starting)endRecording();setText(e.target.value);}}/>
   <div className="voice-editor-actions"><button disabled={pending||listening||starting||!text.trim()} onClick={submit}>Submit Command</button></div>
  </section>
  <section hidden={!responseOpen} className="voice-window voice-response" role="region" aria-label="AI response" aria-busy={processing}>
   <div className="voice-window-heading"><strong>Motion</strong><button className="voice-close" aria-label="Close AI response" onClick={()=>setResponseOpen(false)}>×</button></div>
   <div className="voice-response-content" aria-live="polite">
    {processing?<div className="voice-loading" role="status"><span/><span/><span/><p>Working on it...</p></div>:error?<p className="voice-error" role="alert">{error}</p>:confirmation?<><p>Run this command?</p><blockquote>{confirmation}</blockquote></>:<p className="voice-reply">{reply}</p>}
   </div>
   {!processing&&confirmation&&<div className="voice-response-actions"><button disabled={pending} onClick={()=>send(confirmation)}>Confirm</button><button className="secondary" onClick={()=>{setConfirmation(null);setReply('Cancelled. No changes were made.');}}>Cancel</button></div>}
   {!processing&&proposalId&&<div className="voice-response-actions"><button disabled={pending} onClick={approve}>Approve schedule</button><button className="secondary" onClick={()=>{setProposalId(null);setReply('Schedule left unchanged. You can review the pending suggestion beside the calendar.');}}>Cancel</button></div>}
  </section>
  <section hidden={!active} className="voice-window voice-recording" aria-label="Recording controls">
   <button className="voice-close recording-close" aria-label="Close recording controls" onClick={()=>{endRecording();onClose();}}>×</button>
   <div className={`sound-wave ${listening?'active':''}`} aria-hidden="true">{Array.from({length:31},(_,i)=><i key={i} style={{height:6+Math.sin((i+1)*1.7)**2*(listening?8+level*28:10),animationDelay:`${i*-.045}s`}}/>)}</div>
   <p className="voice-recording-status" role="status"><span className={`recording-dot ${listening?'active':''}`}/>{status}</p>
   <div className="voice-controls"><button disabled={processing} onClick={()=>listening||starting?endRecording():void start()}>{listening||starting?'Stop Recording':'Start Recording'}</button><button className="text-button" aria-label="Open transcript editor" onClick={()=>setEditorOpen(true)}>Type</button></div>
  </section>
 </>;
}
