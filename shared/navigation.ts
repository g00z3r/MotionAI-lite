export type AppPanel='calendar'|'courses'|'settings'|'documents';
// These fixed UI destinations require no model inference or academic write.
export function navigationPanel(text:string):AppPanel|undefined {
  const match=text.trim().match(/^(?:please\s+)?(?:open|show|take me to)\s+(?:the\s+|my\s+)?(calendar|courses|settings|documents)(?:\s+(?:page|panel|tab))?[.! ]*$/i);
  return match?.[1].toLowerCase() as AppPanel|undefined;
}
