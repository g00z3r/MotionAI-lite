import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

type Snapshot = { rect: DOMRect; node: HTMLElement; version: string };
const selector = '[data-motion-id]';
const easing = 'cubic-bezier(.2,.75,.25,1)';

export function useAdaptiveMotion(root: RefObject<HTMLElement | null>, signature: string, view: string) {
  const previous = useRef(new Map<string, Snapshot>());
  const running = useRef(new Map<HTMLElement, Animation>());
  const last = useRef({ signature: '', view: '' });
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        previous.current.forEach(snapshot => {
          if (snapshot.node.isConnected && !running.current.has(snapshot.node)) snapshot.rect = snapshot.node.getBoundingClientRect();
        });
      });
    };
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const cancel = () => { running.current.forEach(animation => animation.cancel()); running.current.clear(); };
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    reduced.addEventListener('change', cancel);
    return () => {
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('resize', measure);
      reduced.removeEventListener('change', cancel);
      cancelAnimationFrame(frame);
      cancel();
    };
  }, []);
  useLayoutEffect(() => {
    const container = root.current;
    if (!container) return;
    const old = previous.current;
    running.current.forEach(animation => animation.cancel());
    running.current.clear();
    const next = new Map<string, Snapshot>();
    container.querySelectorAll<HTMLElement>(selector).forEach(node => next.set(node.dataset.motionId!, {
      rect: node.getBoundingClientRect(), node, version: node.dataset.motionVersion || ''
    }));
    const shouldAnimate = last.current.signature && last.current.signature !== signature && last.current.view === view &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (shouldAnimate) {
      const track = (node: HTMLElement, animation: Animation, cleanup?: () => void) => {
        running.current.set(node, animation);
        animation.onfinish = animation.oncancel = () => {
          if (running.current.get(node) === animation) running.current.delete(node);
          cleanup?.();
        };
      };
      next.forEach(({ node, rect, version }, id) => {
        const before = old.get(id);
        if (before?.version === version || !rect.height) return;
        const dx = before ? before.rect.left - rect.left : 0;
        const dy = before ? before.rect.top - rect.top : 4;
        const scale = before && rect.height ? before.rect.height / rect.height : 1;
        node.style.transformOrigin = 'top left';
        track(node, node.animate([
          { transform: 'translate(' + dx + 'px,' + dy + 'px) scaleY(' + scale + ')', opacity: before ? .76 : 0 },
          { transform: 'none', opacity: 1 }
        ], { duration: 235, easing }));
      });
      const grid = container.parentElement!.getBoundingClientRect();
      old.forEach(({ node, rect }, id) => {
        if (next.has(id) || rect.bottom < grid.top || rect.top > grid.bottom || rect.right < grid.left || rect.left > grid.right) return;
        const ghost = node.cloneNode(true) as HTMLElement;
        ghost.inert = true;
        ghost.setAttribute('aria-hidden', 'true');
        ghost.classList.add('calendar-exit');
        Object.assign(ghost.style, { position: 'fixed', left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px',
          height: rect.height + 'px', margin: '0', zIndex: '2' });
        document.body.append(ghost);
        track(ghost, ghost.animate([{ opacity: .8 }, { opacity: 0 }], { duration: 160, easing }), () => ghost.remove());
      });
    }
    previous.current = next;
    last.current = { signature, view };
  }, [root, signature, view]);
}
