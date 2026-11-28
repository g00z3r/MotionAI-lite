import { z } from 'zod';
import type { ServiceName } from '../../shared/services';
const date = z.iso.date();
const id = z.string().min(1).max(200);
const confidence = z.number().int().min(1).max(5);
const minutes = z.number().int().min(0).max(10080);
const percent = z.number().min(0).max(100);
const range = z.object({ start: date, end: date }).refine(v => v.start <= v.end, 'Start must be before end.');
const report = z.object({ sessionId: id, actualMinutes: minutes, status: z.enum(['completed','missed']), confidence: confidence.optional() }).refine(v => v.status !== 'missed' || v.actualMinutes === 0, 'Missed sessions must have zero minutes.');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const schemas: Record<ServiceName, z.ZodType> = {
  getStudentContext: z.object({}), getAcademicProgress: z.object({}),
  updateStudentProfile: z.object({ patch: z.object({ name: z.string().min(1).max(100).optional(), preferredSessionMinutes: z.number().int().min(5).max(240).optional(), studyPreference: z.enum(['morning','afternoon','evening']).optional() }).strict() }),
  importSyllabus: z.object({ filename: z.string().regex(/\.pdf$/i), pdfBase64: z.string().max(14000000).regex(/^JVBER[A-Za-z0-9+/=\r\n]*$/) }),
  generateSemesterPlan: range, getSchedule: range,
  logStudySession: report,
  submitCheckIn: z.object({ date, confidence: z.record(id,confidence), note: z.string().max(2000), reports: z.array(report).max(100) }),
  updateAvailability: z.object({ availability: z.array(z.object({ id, weekday: z.number().int().min(1).max(7), startTime: time, endTime: time }).refine(v => v.startTime < v.endTime, 'End must be after start.')).max(50) }),
  recordGrade: z.object({ assessmentId: id, gradePercent: percent }),
  updateAcademicGoal: z.object({ goalId: id, targetGrade: percent, weeklyMinutes: minutes }),
  previewScheduleChanges: z.object({ reason: z.string().min(1).max(500) }),
  applyScheduleChanges: z.object({ proposalId: id, approved: z.boolean() }),
  getDailyBriefing: z.object({ date })
};
