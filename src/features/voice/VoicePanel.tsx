// Developer C: replace this mock trigger with the verified VoiceOS integration.
import type { ApplicationServices } from '../../../shared/services';
import type { StudentContext } from '../../../shared/types';
export function VoicePanel({ context, services, run, busy }: { context: StudentContext; services: ApplicationServices; run: (work: () => Promise<unknown>) => void; busy: boolean }) {
  return <section className="card"><span className="eyebrow">VOICEOS / MOCK ADAPTER</span><h2>Say it. Adjust your day.</h2><p>The real VoiceOS connection will plug into these same application services.</p><blockquote>Report how your studies went today.</blockquote><button disabled={busy} onClick={() => run(() => services.submitCheckIn({ date: context.today, confidence: context.courses[0] ? { [context.courses[0].id]: 2 } : {}, note: 'Mock voice report: calculus felt difficult.', reports: [] }))}>Simulate voice check-in</button><p className="muted">Mock command / microphone not connected yet</p></section>;
}
