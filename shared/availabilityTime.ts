export function availabilityClock(value: string, isEnd = false): string | undefined {
  const text = value.trim();
  const canonical = text.match(/^([01]\d|2[0-3]):?([0-5]\d)$/);
  if (canonical) {
    const time = canonical[1]+':'+canonical[2];
    return isEnd&&time==='00:00'?'24:00':time;
  }
  if (isEnd && /^24:?00$/.test(text)) return '24:00';
  const meridiem = text.match(/^(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*([ap])\.?m\.?$/i);
  if (!meridiem) return undefined;
  const hour=Number(meridiem[1])%12+(meridiem[3].toLowerCase()==='p'?12:0);
  const time=String(hour).padStart(2,'0')+':'+(meridiem[2]||'00');
  return isEnd&&time==='00:00'?'24:00':time;
}
