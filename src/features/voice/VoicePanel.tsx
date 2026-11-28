// Developer C: VoiceOS integration status and example voice commands.
import type { ApplicationServices } from '../../../shared/services';
import type { StudentContext } from '../../../shared/types';

export function VoicePanel({ context, services, run, busy }: { context: StudentContext; services: ApplicationServices; run: (work: () => Promise<unknown>) => void; busy: boolean }) {
  const pending = context.proposals.filter(p => p.status === 'pending' && p.sourceRevision === context.revision && p.changes.length > 0);
  const latest = pending.at(-1);

  return (
    <section className="card">
      <span className="eyebrow">VOICEOS · MCP INTEGRATION</span>
      <h2>Say it. Adjust your day.</h2>
      <p>
        VoiceOS connects to Motion through the local MCP integration at{' '}
        <code>server/features/accountability/voiceos</code>. Every voice command calls the same
        shared application services and updates this calendar automatically.
      </p>

      <h3>Connect in VoiceOS</h3>
      <p className="muted">
        Open <strong>VoiceOS → Settings → Agent Mode → Integrations → Install from folder</strong> and
        pick <code>server/features/accountability/voiceos</code> while <code>npm run dev</code> is running.
      </p>

      <h3>Try saying</h3>
      <blockquote>“I got 84 on my calculus midterm.”</blockquote>
      <blockquote>“I skipped calculus today and my confidence is 1 out of 5.”</blockquote>
      <blockquote>“I’m busy Thursdays from 5 to 8 pm.”</blockquote>
      <blockquote>“I have a dentist appointment tomorrow from 2 to 3:30 pm.”</blockquote>
      <blockquote>“Raise my physics goal to 88 percent and 5 hours a week.”</blockquote>
      <blockquote>“Approve the schedule change.”</blockquote>

      <p className="muted">
        Planner date: <strong>{context.today}</strong> · Semester <strong>{context.semester.label}</strong> · Revision <strong>{context.revision}</strong> ·{' '}
        {pending.length === 0
          ? 'No pending schedule approvals.'
          : `${pending.length} pending schedule ${pending.length === 1 ? 'proposal' : 'proposals'} ready for approval.`}
      </p>

      {latest && (
        <button
          disabled={busy}
          onClick={() => run(() => services.applyScheduleChanges({ proposalId: latest.id, approved: true }))}
        >
          Approve latest schedule change
        </button>
      )}
    </section>
  );
}
