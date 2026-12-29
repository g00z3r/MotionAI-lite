import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

export function WorkspaceDialog({ title, close, children, footer, className = '' }: {
  title: string; close: () => void; children: ReactNode; footer?: ReactNode; className?: string;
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
    const focusTarget = dialog.current?.querySelector<HTMLElement>('input[type=search], [data-initial-focus]') || heading.current;
    focusTarget?.focus({ preventScroll: true });
  }, [title]);
  return <dialog ref={dialog} className={'workspace-dialog ' + className} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); close(); }}>
    <div className="dialog-heading">
      <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
      <button type="button" className="secondary dialog-close" onClick={close} aria-label="Close" title="Close">
        <span aria-hidden="true"/>
      </button>
    </div>
    <div className="dialog-content">{children}</div>
    {footer && <div className="dialog-footer">{footer}</div>}
  </dialog>;
}
