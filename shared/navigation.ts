export type AppPanel='calendar'|'courses'|'settings'|'documents';
// These fixed UI destinations require no model inference or academic write.
export function navigationPanel(text:string):AppPanel|undefined {
  const match=text.trim().match(/^(?:please\s+)?(open|show|take me to)\s+(?:(the|my)\s+)?(calendar|courses|settings|documents)(?:\s+(page|panel|tab))?[.! ]*$/i);
  if (!match || match[1].toLowerCase() === 'show' && match[2]?.toLowerCase() === 'my' &&
      match[3].toLowerCase() === 'documents' && !match[4]) return undefined;
  return match[3].toLowerCase() as AppPanel;
}
