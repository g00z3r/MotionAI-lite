import { useEffect, useMemo, useRef, useState } from 'react';
import { sendVoiceCommand, type VoiceAssistantCard, type VoiceCommandResult } from '../../api';
import { CompanionDock, type CompanionState } from './Companion';
import type { SessionRequest } from './StudySession';
import type { ApplicationServices } from '../../../shared/services';
import type { StudentContext, SyllabusResult } from '../../../shared/types';
import { SyllabusReview } from './SyllabusReview';
import { LocalAIProgress } from './LocalAIProgress';

export interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SpeechWindow = Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
interface ChatTurn { role: 'user' | 'assistant'; text: string; card?: VoiceAssistantCard }

// Each recording owns its listeners and builds text only from that recording's results.
export function bindRecognition(rec: Recognition, callbacks: { text: (text: string) => void; end: () => void; error: (error: string) => void }) {
  let active = true;
  rec.onresult = e => {
    if (!active) return;
    const final: string[] = [];
    const interim: string[] = [];
    Array.from(e.results).forEach(result => (result.isFinal ? final : interim).push(result[0].transcript.trim()));
    callbacks.text([...final, ...interim].filter(Boolean).join(' '));
  };
  rec.onend = () => { if (active) callbacks.end(); };
  rec.onerror = e => { if (active) callbacks.error(e.error); };
  return () => { active = false; rec.onresult = null; rec.onend = null; rec.onerror = null; rec.abort(); };
}

function formatDuration(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function diffDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);
}

interface ProactiveReminder {
  key: string;
  assessmentId: string;
  course: string;
  color: string;
  title: string;
  dueDate: string;
  daysUntil: number;
  weightPercent: number;
  currentGrade: number;
  targetGrade: number;
}

function pickProactiveReminder(ctx: StudentContext): ProactiveReminder | null {
  const candidates = ctx.assessments
    .filter(a => a.gradePercent === null)
    .map(a => {
      const daysUntil = diffDays(ctx.today, a.dueDate);
      const windowTag = daysUntil < 0 ? 'overdue' : daysUntil === 0 ? '0d' : daysUntil <= 1 ? '1d' : daysUntil <= 3 ? '3d' : null;
      if (!windowTag) return null;
      const course = ctx.courses.find(c => c.id === a.courseId);
      if (!course) return null;
      const key = `motion-rem:${ctx.profile.id}:${ctx.semester.id}:${a.id}:${windowTag}`;
      try { if (localStorage.getItem(key)) return null; } catch {}
      const urgencyScore = (daysUntil <= 0 ? 100 : (4 - daysUntil) * 25) + a.weightPercent + Math.max(0, course.targetGrade - course.currentGrade) + (5 - course.confidence) * 8;
      return {
        key,
        urgencyScore,
        assessmentId: a.id,
        course: course.name,
        color: course.color,
        title: a.title,
        dueDate: a.dueDate,
        daysUntil,
        weightPercent: a.weightPercent,
        currentGrade: course.currentGrade,
        targetGrade: course.targetGrade
      };
    })
    .filter((x): x is ProactiveReminder & { urgencyScore: number } => !!x)
    .sort((a, b) => b.urgencyScore - a.urgencyScore);

  return candidates[0] ?? null;
}

function StructuredCard({ card }: { card: VoiceAssistantCard }) {
  if (card.kind === 'briefing') {
    return (
      <div className="ai-briefing-card">
        <div className="ai-card-header">
          <strong>{card.greeting} ☀️</strong>
          <span className="ai-card-sub">Here&apos;s what your day looks like.</span>
        </div>
        <div className="ai-briefing-stats">
          <span>{formatDuration(card.plannedMinutes)} planned</span>
          <span>{card.sessionCount} {card.sessionCount === 1 ? 'session' : 'sessions'}</span>
        </div>
        {card.focus.length > 0 && (
          <div className="ai-card-section">
            <span className="ai-section-label">Your focus today</span>
            <ul>
              {card.focus.map((item, idx) => (
                <li key={idx}>
                  <i className="course-dot" style={{ background: item.color }} />
                  <span><strong>{item.course}</strong> · {item.time} ({item.durationMinutes}m)</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {card.watchOut && (
          <div className="ai-callout" style={{ borderLeftColor: card.watchOut.color }}>
            <strong>Keep an eye on {card.watchOut.course}</strong>
            <small>{card.watchOut.detail}</small>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="ai-proposal-card">
      <div className="ai-card-header">
        <strong>{card.headline}</strong>
        <span className={`ai-pill ${card.severity}`}>{card.status === 'applied' ? 'Applied' : card.severity}</span>
      </div>
      {card.changes.length > 0 && (
        <ul>
          {card.changes.map((c, idx) => (
            <li key={idx}>
              <strong>{c.course}</strong> · {c.session}
              <small>{c.from} → {c.to}</small>
            </li>
          ))}
        </ul>
      )}
      {card.unscheduledMinutes > 0 && (
        <small className="ai-warn">{card.unscheduledMinutes} min could not fit in current availability.</small>
      )}
    </div>
  );
}

export function VoiceExperience({
  context,
  services: _services,
  run,
  busy,
  onClose,
  onNavigate,
  active = true,
  sessionRequest,
  onSessionComplete,
  sessionEnding = false
}: {
  context: StudentContext;
  services: ApplicationServices;
  run: (work: () => Promise<unknown>) => void;
  busy: boolean;
  onClose: () => void;
  onNavigate?: (panel:string) => void;
  active?: boolean;
  sessionRequest?: SessionRequest | null;
  onSessionComplete?: () => void;
  sessionEnding?: boolean;
}) {
  const [listening, setListening] = useState(false);
  const [starting, setStarting] = useState(false);
  const [text, setText] = useState('');
  const [attachment,setAttachment]=useState<{filename:string;base64:string}|undefined>();
  const [status, setStatus] = useState('Ready');
  const [level, setLevel] = useState(0);
  const [editorOpen, setEditorOpen] = useState(false);
  const [responseOpen, setResponseOpen] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [rescheduling, setRescheduling] = useState(false);
  const memoryKey = `motion-conversation:${context.profile.id}:${context.semester.id}`;
  const [memory] = useState<{ id: string; history: ChatTurn[]; response?: VoiceCommandResult | null }>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(memoryKey) || 'null');
      if (saved?.id && Array.isArray(saved.history)) return saved;
    } catch {}
    return { id: crypto.randomUUID(), history: [] };
  });
  const importSource=useRef<{filename:string;base64:string}|null>(null);
  const [response, setResponse] = useState<VoiceCommandResult | null>(memory.response || null);
  const [history, setHistory] = useState<ChatTurn[]>(memory.history);
  const [error, setError] = useState('');
  const [celebrating, setCelebrating] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [dismissedKey, setDismissedKey] = useState('');

  const seenRequest = useRef(0);
  const ending = useRef(false);
  const autoDay = useRef('');
  const previousSchedule = useRef(JSON.stringify(context.sessions));
  const conversationBottom = useRef<HTMLDivElement>(null);
  const conversationId = useRef(memory.id);
  const recognition = useRef<Recognition | null>(null);
  const detach = useRef<(() => void) | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const frame = useRef(0);
  const alive = useRef(true);
  const epoch = useRef(0);
  const startingRef = useRef(false);
  const processingRef = useRef(false);
  const inferenceRequest = useRef<AbortController | null>(null);

  const reminder = useMemo(() => {
    const picked = pickProactiveReminder(context);
    return picked && picked.key !== dismissedKey ? picked : null;
  }, [context, dismissedKey]);

  function dismissReminder(key: string) {
    try { localStorage.setItem(key, 'dismissed'); } catch {}
    setDismissedKey(key);
  }

  function release() {
    cancelAnimationFrame(frame.current);
    stream.current?.getTracks().forEach(t => t.stop());
    stream.current = null;
    void audio.current?.close().catch(() => {});
    audio.current = null;
  }
  function endRecording(message = 'Stopped') {
    epoch.current++;
    detach.current?.();
    detach.current = null;
    recognition.current = null;
    startingRef.current = false;
    release();
    if (alive.current) {
      setLevel(0);
      setListening(false);
      setStarting(false);
      setStatus(message);
    }
  }
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; endRecording(); inferenceRequest.current?.abort(); };
  }, []);
  useEffect(() => { if (!active) endRecording(); }, [active]);

  async function start() {
    if (startingRef.current || recognition.current || processingRef.current) return;
    endRecording();
    setText('');
    setEditorOpen(true);
    const Constructor = (window as SpeechWindow).SpeechRecognition || (window as SpeechWindow).webkitSpeechRecognition;
    if (!Constructor) { setStatus('Speech unavailable - type above'); return; }
    const attempt = ++epoch.current;
    startingRef.current = true;
    setStarting(true);
    setError('');
    setStatus('Connecting microphone...');
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current || attempt !== epoch.current) { media.getTracks().forEach(t => t.stop()); return; }
      stream.current = media;
      const ac = new AudioContext();
      audio.current = ac;
      await ac.resume();
      if (!alive.current || attempt !== epoch.current) { media.getTracks().forEach(t => t.stop()); void ac.close().catch(() => {}); return; }
      const analyser = ac.createAnalyser();
      analyser.fftSize = 256;
      ac.createMediaStreamSource(media).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      const tick = () => {
        if (attempt !== epoch.current) return;
        analyser.getByteTimeDomainData(samples);
        const rms = Math.sqrt(samples.reduce((n, v) => n + ((v - 128) / 128) ** 2, 0) / samples.length);
        setLevel(Math.min(1, rms * 8));
        frame.current = requestAnimationFrame(tick);
      };
      tick();
      const rec = new Constructor();
      recognition.current = rec;
      rec.lang = 'en-CA';
      rec.continuous = true;
      rec.interimResults = true;
      detach.current = bindRecognition(rec, {
        text: words => { if (alive.current && attempt === epoch.current) setText(words); },
        error: reason => endRecording(`Microphone: ${reason}`),
        end: () => endRecording('Stopped')
      });
      rec.start();
      startingRef.current = false;
      setStarting(false);
      setListening(true);
      setStatus('Listening');
    } catch (e) {
      if (alive.current && attempt === epoch.current) endRecording(e instanceof Error ? e.message : 'Microphone unavailable');
    }
  }

  async function submit(command = text.trim()) {
    if (!command || busy || processingRef.current) return;
    processingRef.current = true;
    setProcessing(true);
    setError('');
    setResponseOpen(true);
    const cancellation = new AbortController(); inferenceRequest.current = cancellation;
    try {
      const result = await sendVoiceCommand({ text: command, requestId:crypto.randomUUID(), ...(attachment?{attachment}:{}), sessionId: conversationId.current }, cancellation.signal);
      if (!alive.current) return;
      if(attachment&&result.tool==='importSyllabus')importSource.current=attachment;
      setHistory(prev => [...prev.slice(-38), { role: 'user', text: command }, { role: 'assistant', text: result.reply, ...(result.card ? { card: result.card } : {}) }]);
      setResponse(result);
      received(result);
      const navigation=result.data?.navigation as {panel?:string}|undefined;
      if(navigation?.panel && ['calendar','courses','settings','documents'].includes(navigation.panel))onNavigate?.(navigation.panel);
      setText('');
      setAttachment(undefined);
      if (result.mutated) run(() => Promise.resolve());
    } catch (e) {
      if (!alive.current) return;
      setError(cancellation.signal.aborted ? 'Stopped waiting. Review the planner before repeating the request; an action may already have finished.' : e instanceof Error ? e.message : 'Command failed. Please try again.');
    } finally {
      inferenceRequest.current = null;
      processingRef.current = false;
      if (alive.current) setProcessing(false);
    }
  }

  async function confirmAction(tool: string, args: Record<string, unknown>) {
    if (processingRef.current) return;
    processingRef.current = true;
    setProcessing(true);
    setRescheduling(true);
    setError('');
    setResponseOpen(true);
    try {
      let result: VoiceCommandResult | null = null;
      await new Promise<void>((resolve, reject) => {
        run(async () => {
          try {
            result = await sendVoiceCommand({ confirm: { tool, args }, sessionId: conversationId.current });
            resolve();
          } catch (err) {
            reject(err);
            throw err;
          }
        });
      });
      if (!alive.current || !result) return;
      const finalResult = result as VoiceCommandResult;
      setHistory(prev => {
        const cleaned = tool === 'approve_schedule_change'
          ? prev.filter(t => !(t.card?.kind === 'proposal' && t.card.status === 'pending'))
          : prev;
        return [...cleaned.slice(-39), { role: 'assistant', text: finalResult.reply, ...(finalResult.card ? { card: finalResult.card } : {}) }];
      });
      setResponse(finalResult);
      received(finalResult);
      setText('');
    } catch (e) {
      if (!alive.current) return;
      setError(e instanceof Error ? e.message : 'Could not execute action.');
    } finally {
      processingRef.current = false;
      if (alive.current) {
        setProcessing(false);
        setRescheduling(false);
      }
    }
  }

  useEffect(() => {
    try { sessionStorage.setItem(memoryKey, JSON.stringify({ id: conversationId.current, history, response })); } catch {}
  }, [history, response, memoryKey]);

  function received(result: VoiceCommandResult) {
    setSpeaking(true);
    if (result.mutated) setCelebrating(true);
    if ((ending.current || sessionEnding) && result.mutated && result.tool === 'submit_check_in') {
      ending.current = false;
      onSessionComplete?.();
    }
  }

  useEffect(() => {
    if (!speaking) return;
    const timer = setTimeout(() => setSpeaking(false), 2200);
    return () => clearTimeout(timer);
  }, [speaking, history]);

  useEffect(() => {
    if (!celebrating) return;
    const timer = setTimeout(() => setCelebrating(false), 3600);
    return () => clearTimeout(timer);
  }, [celebrating, context.sessions]);

  useEffect(() => {
    const signature = JSON.stringify(context.sessions);
    if (previousSchedule.current !== signature) {
      previousSchedule.current = signature;
      setCelebrating(true);
    }
  }, [context.sessions]);

  useEffect(() => {
    conversationBottom.current?.scrollIntoView({
      block: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    });
  }, [history, processing, responseOpen]);

  useEffect(() => {
    if (processing || busy || !sessionRequest || seenRequest.current === sessionRequest.id) return;
    seenRequest.current = sessionRequest.id;
    setResponseOpen(true);
    if (sessionRequest.kind === 'reopen') { setEditorOpen(true); return; }
    if (sessionRequest.kind === 'evening') {
      ending.current = true;
      setEditorOpen(true);
      void submit("Let's do my evening check-in.");
    } else {
      void submit('Morning briefing');
    }
  }, [sessionRequest, processing, busy]);

  useEffect(() => {
    const key = `motion-briefing:${context.profile.id}:${context.semester.id}:${context.today}`;
    if (autoDay.current === key) return;
    autoDay.current = key;
    try { if (localStorage.getItem(key)) return; } catch {}
    setResponseOpen(true);
    processingRef.current = true;
    setProcessing(true);
    void sendVoiceCommand({ text: 'Morning briefing', sessionId: conversationId.current })
      .then(result => {
        if (!alive.current) return;
        setResponse(result);
        setHistory(prev => [...prev, { role: 'assistant', text: result.reply, ...(result.card ? { card: result.card } : {}) }]);
        received(result);
      const navigation=result.data?.navigation as {panel?:string}|undefined;
      if(navigation?.panel && ['calendar','courses','settings','documents'].includes(navigation.panel))onNavigate?.(navigation.panel);
        try { localStorage.setItem(key, 'shown'); } catch {}
      })
      .catch(e => { if (alive.current) setError(e instanceof Error ? e.message : 'Could not load your briefing.'); })
      .finally(() => { processingRef.current = false; if (alive.current) setProcessing(false); });
  }, [context.today, context.semester.id]);

  const pending = processing || busy;
  const documentLinks = Array.isArray(response?.data?.documents) ? response.data.documents.filter((d:unknown):d is {id:string;title:string}=>!!d&&typeof d==='object'&&typeof (d as {id?:unknown}).id==='string'&&typeof (d as {title?:unknown}).title==='string') : [];
  const needsConfirm = response?.status === 'needs_confirmation' && response.pendingAction;
  const needsApproval = response?.status === 'done' && response.schedule?.needsApproval;
  const companionState: CompanionState = listening
    ? 'listening'
    : rescheduling
      ? 'rescheduling'
      : processing
        ? 'thinking'
        : error
          ? 'error'
          : celebrating
            ? 'celebrating'
            : speaking
              ? 'speaking'
              : 'idle';

  return (
    <>
      <section hidden={!editorOpen} className="voice-window voice-transcript" aria-label="Transcript editor">
        <div className="voice-window-heading">
          <strong>Your words</strong>
          <button className="voice-close" aria-label="Close transcript editor" onClick={() => { endRecording(); setEditorOpen(false); }}>×</button>
        </div>
        <textarea
          aria-label="Command transcript"
          placeholder='Try "Morning briefing", "I&apos;m caught up with calculus", or "I wanna party tonight"'
          value={text}
          onChange={e => { if (listening || starting) endRecording(); setText(e.target.value); }}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !pending && !listening && !starting && text.trim()) { e.preventDefault(); void submit(); } }}
        />
        <div className="voice-editor-actions">
          <label>Attach file <input type="file" disabled={pending} onChange={async e=>{
            const file=e.target.files?.[0];if(!file)return;
            if(file.size>10*1024*1024){setError('Choose a file smaller than 10 MB.');return;}
            const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);
            setAttachment({filename:file.name,base64:btoa(binary)});if(!text.trim())setText(file.name.toLowerCase().endsWith('.pdf')?'Review this academic document':'Save this document');
          }}/></label>
          {attachment&&<small>{attachment.filename} <button type="button" onClick={()=>setAttachment(undefined)}>Remove attachment</button></small>}
          <button disabled={pending || listening || starting || !text.trim()} onClick={() => void submit()}>Send</button>
        </div>
      </section>

      <CompanionDock
        state={companionState}
        open={responseOpen}
        onToggle={() => setResponseOpen(prev => !prev)}
        bubble={
          <section hidden={!responseOpen} className={`companion-bubble${editorOpen ? ' with-transcript' : ''}`} role="region" aria-label="Mr. Motion response" aria-busy={processing}>
            <div className="voice-window-heading">
              <strong>Mr. Motion</strong>
              <button className="voice-close" aria-label="Close AI response" onClick={() => setResponseOpen(false)}>×</button>
            </div>

          {reminder && (
            <div className="ai-reminder-card" style={{ borderLeftColor: reminder.color }}>
              <div className="ai-card-header">
                <strong>
                  {reminder.daysUntil < 0
                    ? `${reminder.course} ${reminder.title} passed`
                    : reminder.daysUntil === 0
                      ? `${reminder.course} ${reminder.title} is due today`
                      : `${reminder.course} ${reminder.title} in ${reminder.daysUntil}d`}
                </strong>
                <span className="ai-pill major">{reminder.weightPercent}%</span>
              </div>
              <small>
                Due {reminder.dueDate} · Current {reminder.currentGrade}% vs {reminder.targetGrade}% target
              </small>
              <div className="ai-quick-replies">
                <button type="button" className="secondary" onClick={() => dismissReminder(reminder.key)}>I&apos;m prepared</button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    dismissReminder(reminder.key);
                    void submit(`I need more time for ${reminder.course}`);
                  }}
                >
                  I need more time
                </button>
              </div>
            </div>
          )}

          <div className="voice-response-content" aria-live="polite">
            {processing ? (
              <div className="voice-loading"><span /><span /><span />{rescheduling?<p role="status">Adapting your schedule...</p>:<LocalAIProgress document={!!attachment}/>}</div>
            ) : error ? (
              <p className="voice-error" role="alert">{error}</p>
            ) : history.length > 0 ? (
              history.slice(-8).map((turn, i) => (
                <div key={i} className={`chat-turn ${turn.role}`}>
                  <p className={turn.role === 'user' ? 'voice-user-turn' : 'voice-reply'}>{turn.text}</p>
                  {turn.card && <StructuredCard card={turn.card} />}
                </div>
              ))
            ) : (
              <p className="voice-reply">{response?.reply || 'Ask me anything about your schedule.'}</p>
            )}
            <div ref={conversationBottom} />
          </div>
          {processing&&!rescheduling&&inferenceRequest.current&&<button className="text-button" onClick={()=>inferenceRequest.current?.abort()}>Stop waiting</button>}
          {!processing&&!!response?.data?.intelligence&&<small className="quiet" role="status">{(response.data.intelligence as {used?:boolean;fallback?:boolean}).fallback?'Local AI fallback · deterministic assistant':(response.data.intelligence as {used?:boolean}).used?response?.tool==='conversation'?'Local conversation · no planner changes':'Local AI · checked application results':''}</small>}

          {!processing && needsConfirm && (
            <div className="voice-response-actions">
              <button disabled={pending} onClick={() => void confirmAction(response!.pendingAction!.tool, response!.pendingAction!.args)}>
                Confirm {response!.pendingAction!.title}
              </button>
              <button
                className="secondary"
                onClick={() => {
                  setResponse(null);
                  setHistory(prev => [...prev.slice(-39), { role: 'assistant', text: 'Cancelled. Nothing was changed.' }]);
                }}
              >
                Cancel
              </button>
            </div>
          )}
          {!processing && typeof (response?.data?.preview as {text?:unknown}|undefined)?.text==='string' && (
            <details><summary>Extracted syllabus text</summary><pre style={{whiteSpace:'pre-wrap',maxHeight:220,overflow:'auto'}}>{String((response!.data!.preview as {text:string}).text)}</pre></details>
          )}
          {!processing&&importSource.current&&!!(response?.data?.preview as SyllabusResult|undefined)?.draft&&<details className="chat-syllabus-review"><summary>Review & confirm course structure</summary><SyllabusReview key={JSON.stringify((response!.data!.preview as SyllabusResult).draft)} s={context} preview={response!.data!.preview as SyllabusResult} source={importSource.current} save={async work=>{await work();run(()=>Promise.resolve());}} onSaved={()=>{importSource.current=null;setHistory(v=>[...v,{role:'assistant',text:'Reviewed course structure saved. Check the planner for a schedule proposal.'}]);setResponse(null);}}/></details>}
          {!processing && documentLinks.length>0 && <ul aria-label="Course document downloads">{documentLinks.map(d=><li key={d.id}><a href={`/api/documents/${encodeURIComponent(d.id)}`} target="_blank" rel="noreferrer">{d.title}</a></li>)}</ul>}

          {!processing && needsApproval && (
            <div className="voice-response-actions">
              <button disabled={pending} onClick={() => void confirmAction('approve_schedule_change', { proposalId: response!.schedule!.proposalId })}>
                Approve schedule
              </button>
              <button
                className="secondary"
                onClick={() => {
                  setResponse(prev => (prev ? { ...prev, schedule: undefined } : null));
                  setHistory(prev => [...prev.slice(-39), { role: 'assistant', text: 'Left unchanged for now. You can approve it anytime from the sidebar.' }]);
                }}
              >
                Keep current
              </button>
            </div>
          )}

          <div className="companion-compose">
            <button className="text-button" onClick={() => setEditorOpen(true)}>Reply</button>
            <button className="text-button" disabled={pending} onClick={() => void submit('Morning briefing')}>Briefing</button>
            <button className="text-button" disabled={pending} onClick={() => void submit("I'm done studying for today.")}>Check-in</button>
          </div>
          </section>
        }
      />

      <section hidden={!active} className="voice-window voice-recording" aria-label="Recording controls">
        <button className="voice-close recording-close" aria-label="Close recording controls" onClick={() => { endRecording(); onClose(); }}>×</button>
        <div className={`sound-wave ${listening ? 'active' : ''}`} aria-hidden="true">
          {Array.from({ length: 31 }, (_, i) => (
            <i key={i} style={{ height: 6 + Math.sin((i + 1) * 1.7) ** 2 * (listening ? 8 + level * 28 : 10), animationDelay: `${i * -0.045}s` }} />
          ))}
        </div>
        <p className="voice-recording-status" role="status"><span className={`recording-dot ${listening ? 'active' : ''}`} />{status}</p>
        <div className="voice-controls">
          <button disabled={processing} onClick={() => (listening || starting ? endRecording() : void start())}>
            {listening || starting ? 'Stop Recording' : 'Start Recording'}
          </button>
          <button className="text-button" aria-label="Open transcript editor" onClick={() => setEditorOpen(true)}>Type</button>
        </div>
      </section>
    </>
  );
}
