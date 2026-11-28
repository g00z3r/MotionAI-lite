import {useEffect,useRef,useState} from 'react';
import type {ApplicationServices} from '../../../shared/services';
import type {StudentContext} from '../../../shared/types';
interface Recognition {continuous:boolean;interimResults:boolean;lang:string;onresult:((e:{results:ArrayLike<{isFinal:boolean;0:{transcript:string}}>})=>void)|null;onerror:((e:{error:string})=>void)|null;onend:(()=>void)|null;start():void;stop():void;abort():void}
type SpeechWindow=Window & {SpeechRecognition?:new()=>Recognition;webkitSpeechRecognition?:new()=>Recognition};
export function VoiceExperience({context,services,run,busy,onClose}:{context:StudentContext;services:ApplicationServices;run:(work:()=>Promise<unknown>)=>void;busy:boolean;onClose:()=>void}){
 const [listening,setListening]=useState(false);const [text,setText]=useState('');const [status,setStatus]=useState('Ready when you are');const [level,setLevel]=useState(0);const [starting,setStarting]=useState(false);
 const conversationId=useRef(crypto.randomUUID());const [reply,setReply]=useState('');
 const recognition=useRef<Recognition|null>(null);const stream=useRef<MediaStream|null>(null);const audio=useRef<AudioContext|null>(null);const frame=useRef(0);const alive=useRef(true);const epoch=useRef(0);
 function release(){cancelAnimationFrame(frame.current);stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;void audio.current?.close().catch(()=>{});audio.current=null;}
 function stop(){epoch.current++;recognition.current?.stop();release();setLevel(0);setListening(false);setStarting(false);setStatus('Stopped. Review your words below.');}
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;epoch.current++;recognition.current?.abort();release();};},[]);
 async function start(){
 const Constructor=(window as SpeechWindow).SpeechRecognition||(window as SpeechWindow).webkitSpeechRecognition;
 if(!Constructor){setStatus('Speech transcription is unavailable in this browser. Type your report below.');return;}
 const attempt=++epoch.current;setStarting(true);setStatus('Requesting microphone access...');
 try{
 const media=await navigator.mediaDevices.getUserMedia({audio:true});
 if(!alive.current||attempt!==epoch.current){media.getTracks().forEach(t=>t.stop());return;}
 stream.current=media;const ac=new AudioContext();audio.current=ac;await ac.resume();if(!alive.current||attempt!==epoch.current){media.getTracks().forEach(t=>t.stop());void ac.close().catch(()=>{});return;}const analyser=ac.createAnalyser();analyser.fftSize=256;ac.createMediaStreamSource(media).connect(analyser);const samples=new Uint8Array(analyser.fftSize);
 const tick=()=>{analyser.getByteTimeDomainData(samples);const rms=Math.sqrt(samples.reduce((n,v)=>n+((v-128)/128)**2,0)/samples.length);setLevel(Math.min(1,rms*8));frame.current=requestAnimationFrame(tick);};tick();
 const rec=new Constructor();recognition.current=rec;rec.lang='en-CA';rec.continuous=true;rec.interimResults=true;
 const prefix=text.trim();rec.onresult=e=>{if(!alive.current||attempt!==epoch.current)return;const words=Array.from(e.results).map(r=>r[0].transcript).join(' ');setText([prefix,words].filter(Boolean).join(' '));};
 rec.onerror=e=>{if(attempt!==epoch.current)return;if(alive.current){setStatus(`Transcription stopped (${e.error}). You can edit or type your report.`);setListening(false);setStarting(false);setLevel(0);}release();};
 rec.onend=()=>{if(attempt!==epoch.current)return;if(alive.current){setStatus(previous=>previous.startsWith('Listening')?'Listening ended. Review your words below.':previous);}if(alive.current){setListening(false);setStarting(false);setLevel(0);}release();};
 rec.start();setListening(true);setStarting(false);setStatus('Listening. Speak naturally.');
 }catch(e){release();if(alive.current){setStarting(false);setListening(false);setStatus(e instanceof Error?e.message:'Microphone unavailable. Type your report instead.');}}
 }
 return <><section className="live-transcript" role="region" aria-label="Live speech transcript"><div><span className={`recording-dot ${listening?'active':''}`}/><strong>{listening?'Listening':'Your words'}</strong><button className="text-button" onClick={()=>{stop();onClose();}}>Close</button></div><p aria-live="polite">{text||'Your spoken words will appear here as you talk.'}</p></section><section className="voice-wave-panel" role="dialog" aria-label="Voice assistant"><div className={`sound-wave ${listening?'active':''}`} aria-hidden="true">{Array.from({length:31},(_,i)=><i key={i} style={{height:8+Math.sin((i+1)*1.7)**2*(listening?12+level*68:12),animationDelay:`${i*-.045}s`}}/>)}</div><p role="status">{status}</p><div className="voice-controls">{listening||starting?<button onClick={stop}>Stop listening</button>:<button onClick={()=>void start()}>Start listening</button>}<button className="secondary" disabled={listening||starting||busy||!text.trim()} onClick={()=>run(async()=>{const response=await fetch('/api/voice/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,conversationId:conversationId.current,semesterId:context.semester.id})});const body=await response.json();if(!response.ok)throw new Error(body.error?.message||'Command failed.');setReply(body.data.message||body.data.briefing?.text||JSON.stringify(body.data));setText('');})}>Send</button></div>{reply&&<p className="assistant-reply" aria-live="polite">{reply}</p>}<label className="transcript-editor">Review or type your report<textarea disabled={listening||starting} value={text} onChange={e=>setText(e.target.value)}/></label><small>Browser speech uses the shared Motion command handlers. For VoiceOS, enable Motion Planner in the desktop app and use Agent Mode. Browser transcription may use your browser's speech service.</small></section></>;
}
