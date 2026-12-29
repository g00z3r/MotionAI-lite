import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { clockLabel, clockMinute, longDate } from './workspaceDates';

type FieldProps = ComponentPropsWithoutRef<'input'> & { type: 'date' | 'time' | 'datetime-local' };

export function WorkspaceDateField({ type, value, defaultValue, onChange, ...props }: FieldProps) {
  const [entered, setEntered] = useState(String(defaultValue ?? ''));
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const form = input.current?.form;
    if (!form || value !== undefined) return;
    const reset = () => setEntered(String(defaultValue ?? ''));
    form.addEventListener('reset', reset);
    return () => form.removeEventListener('reset', reset);
  }, [value, defaultValue]);
  const current = String(value ?? entered);
  const [date, time] = type === 'datetime-local' ? current.split('T') : type === 'date' ? [current] : ['', current];
  const readable = [date && longDate(date), time && clockLabel(clockMinute(time))].filter(Boolean).join(' · ');
  return <span className={'workspace-date-field' + (readable ? ' has-value' : '')}>
    <input {...props} ref={input} type={type} value={value} defaultValue={defaultValue} onChange={event => {
      if (value === undefined) setEntered(event.currentTarget.value);
      onChange?.(event);
    }}/>
    {readable && <span className="workspace-date-value" aria-hidden="true">{readable}</span>}
  </span>;
}
