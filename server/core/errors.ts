export class ServiceError extends Error { constructor(public code: string, message: string) { super(message); } }
export function requireRecord<T>(record: T | undefined, label: string): T {
  if (!record) throw new ServiceError('NOT_FOUND', `${label} was not found.`);
  return record;
}
