import {useEffect,useRef,useState} from 'react';
import {sendVoiceCommand,type VoiceCommandResult} from '../../api';
import {Companion} from './Companion';
import type {SessionRequest} from './StudySession';
import type {ApplicationServices} from '../../../shared/services';
import type {StudentContext} from '../../../shared/types';

export interface Recognition {
 continuous:boolean; interimResults:boolean; lang:string;
 onresult:((e:{results:ArrayLike<{isFinal:boolean;0:{transcript:string}}>})=>void)|null;
 onerror:((e:{error:string})=>void)|null; onend:(()=>void)|null;
 start():void; stop():void; abort():void;
}
type SpeechWindow=Window & {SpeechRecognition?:new()=>Recognition;webkitSpeechRecognition?:new()=>Recognition};
interface ChatTurn { role: 'user' | 'assistant'; text: string }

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

export function VoiceExperience({context,services: _services,run,busy,onClose,active=true,sessionRequest,onSessionComplete,sessionEnding=false}:{context:StudentContext;services:ApplicationServices;run:(work:()=>Promise<unknown>)=>void;busy:boolean;onClose:()=>void;active?:boolean;sessionRequest?:SessionRequest|null;onSessionComplete?:()=>void;sessionEnding?:boolean}){
 const [listening,setListening]=useState(false);const [starting,setStarting]=useState(false);
 const [text,setText]=useState('');const [status,setStatus]=useState('Ready');const [level,setLevel]=useState(0);
 const [editorOpen,setEditorOpen]=useState(false);const [responseOpen,setResponseOpen]=useState(false);
 const [processing,setProcessing]=useState(false);
 const memoryKey=`motion-conversation:${context.profile.id}:${context.semester.id}`;
 const [memory]=useState<{id:string;history:ChatTurn[];response?:VoiceCommandResult|null}>(()=>{try{const saved=JSON.parse(sessionStorage.getItem(memoryKey)||'null');if(saved?.id&&Array.isArray(saved.history))return saved;}catch{}return {id:crypto.randomUUID(),history:[]};});
 const [response,setResponse]=useState<VoiceCommandResult|null>(memory.response||null);
 const [history,setHistory]=useState<ChatTurn[]>(memory.history);const [error,setError]=useState('');
 const [celebrating,setCelebrating]=useState(false);const [speaking,setSpeaking]=useState(false);
 const seenRequest=useRef(0);const ending=useRef(false);const autoDay=useRef('');const previousSchedule=useRef(JSON.stringify(context.sessions));const conversationBottom=useRef<HTMLDivElement>(null);
 const conversationId=useRef(memory.id);const recognition=useRef<Recognition|null>(null);const detach=useRef<(()=>void)|null>(null);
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
  const attempt=++epoch.current;startingRef.current=true;setStarting(true);setError('');setStatus('Connecting microphone...');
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

 async function submit(command=text.trim()){if(!command||busy||processingRef.current)return;
  processingRef.current=true;setProcessing(true);setError('');setResponseOpen(true);
  try{
   const result=await sendVoiceCommand({text:command,sessionId:conversationId.current});
   if(!alive.current)return;
   setHistory(prev=>[...prev.slice(-38),{role:'user',text:command},{role:'assistant',text:result.reply}]);
   setResponse(result);received(result);
   setText('');
   if(result.mutated)run(()=>Promise.resolve());
  }catch(e){
   if(!alive.current)return;
   setError(e instanceof Error?e.message:'Command failed. Please try again.');
  }finally{processingRef.current=false;if(alive.current)setProcessing(false);}
 }

 async function confirmAction(tool:string,args:Record<string,unknown>){
  if(processingRef.current)return;
  processingRef.current=true;setProcessing(true);setError('');setResponseOpen(true);
  try{
   let result:VoiceCommandResult|null=null;
   await new Promise<void>((resolve,reject)=>{
    run(async()=>{
     try{result=await sendVoiceCommand({confirm:{tool,args},sessionId:conversationId.current});resolve();}
     catch(err){reject(err);throw err;}
    });
   });
   if(!alive.current||!result)return;
   const finalResult=result as VoiceCommandResult;
   setHistory(prev=>[...prev.slice(-39),{role:'assistant',text:finalResult.reply}]);
   setResponse(finalResult);received(finalResult);
   setText('');
  }catch(e){
   if(!alive.current)return;
   setError(e instanceof Error?e.message:'Could not execute action.');
  }finally{processingRef.current=false;if(alive.current)setProcessing(false);}
 }

 useEffect(()=>{try{sessionStorage.setItem(memoryKey,JSON.stringify({id:conversationId.current,history,response}));}catch{}},[history,response,memoryKey]);
 function received(result:VoiceCommandResult){
  setSpeaking(true);if(result.mutated)setCelebrating(true);
  if((ending.current||sessionEnding)&&result.mutated&&result.tool==='submit_check_in'){ending.current=false;onSessionComplete?.();}
 }
 useEffect(()=>{if(!speaking)return;const timer=setTimeout(()=>setSpeaking(false),2200);return()=>clearTimeout(timer);},[speaking,history]);
 useEffect(()=>{if(!celebrating)return;const timer=setTimeout(()=>setCelebrating(false),3600);return()=>clearTimeout(timer);},[celebrating,context.sessions]);
 useEffect(()=>{const signature=JSON.stringify(context.sessions);if(previousSchedule.current!==signature){previousSchedule.current=signature;setCelebrating(true);}},[context.sessions]);
 useEffect(()=>{conversationBottom.current?.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});},[history,processing,responseOpen]);
 useEffect(()=>{
  if(processing||busy||!sessionRequest||seenRequest.current===sessionRequest.id)return;
  seenRequest.current=sessionRequest.id;setResponseOpen(true);
  if(sessionRequest.kind==='reopen'){setEditorOpen(true);return;}
  if(sessionRequest.kind==='evening'){ending.current=true;setEditorOpen(true);void submit("Let's do my evening check-in.");}
  else void submit('Morning briefing');
 },[sessionRequest,processing,busy]);
 useEffect(()=>{
  const key=`motion-briefing:${context.profile.id}:${context.semester.id}:${context.today}`;
  if(autoDay.current===key)return;autoDay.current=key;
  try{if(localStorage.getItem(key))return;}catch{}
  // A successful read marks the academic day; refreshes do not repeat the greeting.
  setResponseOpen(true);processingRef.current=true;setProcessing(true);
  void sendVoiceCommand({text:'Morning briefing',sessionId:conversationId.current}).then(result=>{
   if(!alive.current)return;setResponse(result);setHistory(prev=>[...prev,{role:'assistant',text:result.reply}]);received(result);
   try{localStorage.setItem(key,'shown');}catch{}
  }).catch(e=>{if(alive.current)setError(e instanceof Error?e.message:'Could not load your briefing.');}).finally(()=>{processingRef.current=false;if(alive.current)setProcessing(false);});
 },[context.today,context.semester.id]);
 const pending=processing||busy;
 const needsConfirm=response?.status==='needs_confirmation'&&response.pendingAction;
 const needsApproval=response?.status==='done'&&response.schedule?.needsApproval;

 return <>
  <section hidden={!editorOpen} className="voice-window voice-transcript" aria-label="Transcript editor">
   <div className="voice-window-heading"><strong>Your words</strong><button className="voice-close" aria-label="Close transcript editor" onClick={()=>{endRecording();setEditorOpen(false);}}>×</button></div>
   <textarea aria-label="Command transcript" placeholder='Try "Morning briefing", "I&apos;m done studying for today", or "I got 55% on my calculus midterm"' value={text} onChange={e=>{if(listening||starting)endRecording();setText(e.target.value);}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!pending&&!listening&&!starting&&text.trim()){e.preventDefault();void submit();}}}/>
   <div className="voice-editor-actions"><button disabled={pending||listening||starting||!text.trim()} onClick={()=>void submit()}>Submit Command</button></div>
  </section>
  <div className="companion-dock"><section hidden={!responseOpen} className="companion-bubble" role="region" aria-label="AI response" aria-busy={processing}>
   <div className="voice-window-heading"><strong>Motion · {context.today}</strong><button className="voice-close" aria-label="Close AI response" onClick={()=>setResponseOpen(false)}>×</button></div>
   <div className="voice-response-content" aria-live="polite">
    {processing?<div className="voice-loading" role="status"><span/><span/><span/><p>Working on it...</p></div>
     :error?<p className="voice-error" role="alert">{error}</p>
     :history.length>0?history.map((turn,i)=><p key={i} className={turn.role==='user'?'voice-user-turn':'voice-reply'}><strong>{turn.role==='user'?'You: ':'Motion: '}</strong>{turn.text}</p>)
     :<p className="voice-reply">{response?.reply}</p>}
    <div ref={conversationBottom}/></div>
   {!processing&&needsConfirm&&<div className="voice-response-actions">
    <button disabled={pending} onClick={()=>void confirmAction(response!.pendingAction!.tool,response!.pendingAction!.args)}>Confirm {response!.pendingAction!.title}</button>
    <button className="secondary" onClick={()=>{setResponse(null);setHistory(prev=>[...prev.slice(-39),{role:'assistant',text:'Cancelled. No changes were made.'}]);}}>Cancel</button>
   </div>}
   {!processing&&needsApproval&&<div className="voice-response-actions">
    <button disabled={pending} onClick={()=>void confirmAction('approve_schedule_change',{proposalId:response!.schedule!.proposalId})}>Approve schedule</button>
    <button className="secondary" onClick={()=>{setResponse(prev=>prev?{...prev,schedule:undefined}:null);setHistory(prev=>[...prev.slice(-39),{role:'assistant',text:'Schedule left unchanged. You can review the pending suggestion beside the calendar.'}]);}}>Cancel</button>
   </div>}
  <div className="companion-compose"><button className="text-button" onClick={()=>setEditorOpen(true)}>Reply</button><button className="text-button" disabled={pending} onClick={()=>void submit("Morning briefing")}>Briefing</button></div></section><Companion state={listening?"listening":processing?"thinking":celebrating?"celebrating":speaking?"speaking":"idle"} open={responseOpen} onClick={()=>setResponseOpen(!responseOpen)}/></div>
  <section hidden={!active} className="voice-window voice-recording" aria-label="Recording controls">
   <button className="voice-close recording-close" aria-label="Close recording controls" onClick={()=>{endRecording();onClose();}}>×</button>
   <div className={`sound-wave ${listening?'active':''}`} aria-hidden="true">{Array.from({length:31},(_,i)=><i key={i} style={{height:6+Math.sin((i+1)*1.7)**2*(listening?8+level*28:10),animationDelay:`${i*-.045}s`}}/>)}</div>
   <p className="voice-recording-status" role="status"><span className={`recording-dot ${listening?'active':''}`}/>{status}</p>
   <div className="voice-controls"><button disabled={processing} onClick={()=>listening||starting?endRecording():void start()}>{listening||starting?'Stop Recording':'Start Recording'}</button><button className="text-button" aria-label="Open transcript editor" onClick={()=>setEditorOpen(true)}>Type</button></div>
  </section>
 </>;
}
