import {useEffect,useRef,useState} from 'react';
import {sendVoiceCommand,type VoiceCommandResult} from '../../api';
import type {ApplicationServices} from '../../../shared/services';
import type {StudentContext} from '../../../shared/types';
interface Recognition {continuous:boolean;interimResults:boolean;lang:string;onresult:((e:{results:ArrayLike<{isFinal:boolean;0:{transcript:string}}>})=>void)|null;onerror:((e:{error:string})=>void)|null;onend:(()=>void)|null;start():void;stop():void;abort():void}
type SpeechWindow=Window & {SpeechRecognition?:new()=>Recognition;webkitSpeechRecognition?:new()=>Recognition};
interface ChatTurn { role: 'user' | 'assistant'; text: string }
export function VoiceExperience({context,services: _services,run,busy,onClose}:{context:StudentContext;services:ApplicationServices;run:(work:()=>Promise<unknown>)=>void;busy:boolean;onClose:()=>void}){
 const [listening,setListening]=useState(false);const [text,setText]=useState('');const [status,setStatus]=useState('Ready when you are');const [level,setLevel]=useState(0);const [starting,setStarting]=useState(false);
 const [processing,setProcessing]=useState(false);const [response,setResponse]=useState<VoiceCommandResult|null>(null);const [history,setHistory]=useState<ChatTurn[]>([]);const [error,setError]=useState('');
 const sessionId=useRef(`voice-${Math.random().toString(36).slice(2,10)}`);
 const recognition=useRef<Recognition|null>(null);const stream=useRef<MediaStream|null>(null);const audio=useRef<AudioContext|null>(null);const frame=useRef(0);const alive=useRef(true);const epoch=useRef(0);
 function release(){cancelAnimationFrame(frame.current);stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;void audio.current?.close().catch(()=>{});audio.current=null;}
 function stop(){epoch.current++;recognition.current?.stop();release();setLevel(0);setListening(false);setStarting(false);setStatus('Stopped. Review your message below.');}
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;epoch.current++;recognition.current?.abort();release();};},[]);
 async function start(){
 const Constructor=(window as SpeechWindow).SpeechRecognition||(window as SpeechWindow).webkitSpeechRecognition;
 if(!Constructor){setStatus('Speech transcription is unavailable in this browser. Type your message below.');return;}
 const attempt=++epoch.current;setStarting(true);setError('');setStatus('Requesting microphone access...');
 try{
 const media=await navigator.mediaDevices.getUserMedia({audio:true});
 if(!alive.current||attempt!==epoch.current){media.getTracks().forEach(t=>t.stop());return;}
 stream.current=media;const ac=new AudioContext();audio.current=ac;await ac.resume();if(!alive.current||attempt!==epoch.current){media.getTracks().forEach(t=>t.stop());void ac.close().catch(()=>{});return;}const analyser=ac.createAnalyser();analyser.fftSize=256;ac.createMediaStreamSource(media).connect(analyser);const samples=new Uint8Array(analyser.fftSize);
 const tick=()=>{analyser.getByteTimeDomainData(samples);const rms=Math.sqrt(samples.reduce((n,v)=>n+((v-128)/128)**2,0)/samples.length);setLevel(Math.min(1,rms*8));frame.current=requestAnimationFrame(tick);};tick();
 const rec=new Constructor();recognition.current=rec;rec.lang='en-CA';rec.continuous=true;rec.interimResults=true;
 const prefix=text.trim();rec.onresult=e=>{if(!alive.current||attempt!==epoch.current)return;const words=Array.from(e.results).map(r=>r[0].transcript).join(' ');setText([prefix,words].filter(Boolean).join(' '));};
 rec.onerror=e=>{if(attempt!==epoch.current)return;if(alive.current){setStatus(`Transcription stopped (${e.error}). You can edit or type your message.`);setListening(false);setStarting(false);setLevel(0);}release();};
 rec.onend=()=>{if(attempt!==epoch.current)return;if(alive.current){setStatus(previous=>previous.startsWith('Listening')?'Listening ended. Review your message below.':previous);}if(alive.current){setListening(false);setStarting(false);setLevel(0);}release();};
 rec.start();setListening(true);setStarting(false);setStatus('Listening. Speak naturally.');
 }catch(e){release();if(alive.current){setStarting(false);setListening(false);setStatus(e instanceof Error?e.message:'Microphone unavailable. Type your message instead.');}}
 }
 async function submitCommand(){
  const trimmed=text.trim();if(!trimmed)return;
  setProcessing(true);setError('');setStatus('Thinking...');
  try{
   const result=await sendVoiceCommand({text:trimmed,sessionId:sessionId.current});
   if(!alive.current)return;
   setHistory(prev=>[...prev.slice(-6),{role:'user',text:trimmed},{role:'assistant',text:result.reply}]);
   setResponse(result);
   setText('');
   setStatus(result.status==='needs_confirmation'?'Confirm this action to update your planner.':'Ready for your reply.');
   if(result.mutated)run(()=>Promise.resolve());
  }catch(e){
   if(!alive.current)return;
   setError(e instanceof Error?e.message:'Could not process command.');
   setStatus('Could not complete that request.');
  }finally{if(alive.current)setProcessing(false);}
 }
 async function confirmTool(tool:string,args:Record<string,unknown>,label:string){
  setProcessing(true);setError('');setStatus(label);
  try{
   let result:VoiceCommandResult|null=null;
   await new Promise<void>((resolve,reject)=>{
    run(async()=>{
     try{result=await sendVoiceCommand({confirm:{tool,args},sessionId:sessionId.current});resolve();}
     catch(err){reject(err);throw err;}
    });
   });
   if(!alive.current||!result)return;
   const finalResult=result as VoiceCommandResult;
   setHistory(prev=>[...prev.slice(-7),{role:'assistant',text:finalResult.reply}]);
   setResponse(finalResult);
   setText('');
   setStatus(finalResult.schedule?.needsApproval?'Updated. Review the proposed schedule change below.':'Planner updated.');
  }catch(e){
   if(!alive.current)return;
   setError(e instanceof Error?e.message:'Could not execute action.');
   setStatus('Action failed.');
  }finally{if(alive.current)setProcessing(false);}
 }
 const disabled=listening||starting||busy||processing;
 return <>
  <section className="live-transcript" role="region" aria-label="Live speech transcript">
   <div><span className={`recording-dot ${listening?'active':''}`}/><strong>{listening?'Listening':'Your words'}</strong><button className="text-button" onClick={()=>{stop();onClose();}}>Close</button></div>
   <p aria-live="polite">{text||'Your spoken words will appear here as you talk.'}</p>
  </section>
  <section className="voice-wave-panel" role="dialog" aria-label="Voice assistant">
   <div className={`sound-wave ${listening?'active':''}`} aria-hidden="true">{Array.from({length:31},(_,i)=><i key={i} style={{height:8+Math.sin((i+1)*1.7)**2*(listening?12+level*68:12),animationDelay:`${i*-.045}s`}}/>)}</div>
   <p role="status">{processing&&<span className="spinner"/>}{status}</p>
   <div className="voice-controls">
    {listening||starting?<button onClick={stop}>Stop listening</button>:<button disabled={processing} onClick={()=>void start()}>Start listening</button>}
    <button className="secondary" disabled={disabled||!text.trim()} onClick={()=>void submitCommand()}>{processing?'Processing…':'Send'}</button>
   </div>
   {error&&<p className="voice-error" role="alert">{error}</p>}
   {(history.length>0||response)&&<div className="voice-response" aria-live="polite">
    {history.slice(-4).map((turn,i)=><p key={i} className={turn.role==='user'?'voice-user-turn':''}><strong>{turn.role==='user'?'You: ':'Motion: '}</strong>{turn.text}</p>)}
    {response?.status==='needs_confirmation'&&response.pendingAction&&(
     <div className="voice-confirm-actions">
      <button disabled={processing||busy} onClick={()=>void confirmTool(response.pendingAction!.tool,response.pendingAction!.args,'Saving changes...')}>Confirm {response.pendingAction.title}</button>
      <button className="secondary" disabled={processing} onClick={()=>{setResponse(null);setStatus('Cancelled. Nothing was changed.');}}>Cancel</button>
     </div>
    )}
    {response?.status==='done'&&response.schedule?.needsApproval&&(
     <div className="voice-confirm-actions">
      <button disabled={processing||busy} onClick={()=>void confirmTool('approve_schedule_change',{proposalId:response.schedule!.proposalId},'Approving schedule change...')}>Approve schedule change</button>
     </div>
    )}
   </div>}
   <label className="transcript-editor">Review or type your message<textarea disabled={listening||starting||processing} placeholder='Try "Morning briefing", "I&apos;m done studying for today", or "I got 55% on my calculus midterm"' value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!disabled&&text.trim()){e.preventDefault();void submitCommand();}}}/></label>
   <small>Planner date: {context.today} · Context-aware academic coach · VoiceOS desktop MCP stays active independently.</small>
  </section>
 </>;
}
