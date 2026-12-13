import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

export function WorkspaceDialog({ title, close, children, className = '' }: {
  title: string; close: () => void; children: ReactNode; className?: string;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    const opener = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    const focusTarget = dialog.current?.querySelector<HTMLInputElement>('input[type=search]') || heading.current;
    focusTarget?.focus({ preventScroll: true });
  }, [title]);
  return <dialog ref={dialog} className={'workspace-dialog ' + className} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); close(); }}>
    <div className="dialog-heading">
      <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
      <button className="secondary" onClick={close}>Close</button>
    </div>
    <div className="dialog-content">{children}</div>
  </dialog>;
}
