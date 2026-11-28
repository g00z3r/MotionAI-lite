import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

export type CompanionState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'rescheduling' | 'celebrating' | 'error';

interface Position { x: number; y: number }

const STORAGE_KEY = 'mr-motion-position';
const VIEWPORT_PAD = 10;
const BUBBLE_GAP = 10;
const DRAG_THRESHOLD = 6;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

function mascotSize(): { w: number; h: number } {
  if (typeof window === 'undefined') return { w: 112, h: 132 };
  if (window.innerWidth <= 760) return { w: 70, h: 92 };
  if (window.innerHeight <= 550) return { w: 112, h: 85 };
  return { w: 112, h: 132 };
}

function defaultPosition(): Position {
  if (typeof window === 'undefined') return { x: 0, y: 0 };
  const { w, h } = mascotSize();
  const rightInset = window.innerWidth <= 760 ? 8 : 22;
  const bottomInset = window.innerWidth <= 760 ? 10 : 12;
  return {
    x: clamp(window.innerWidth - w - rightInset, VIEWPORT_PAD, Math.max(VIEWPORT_PAD, window.innerWidth - w - VIEWPORT_PAD)),
    y: clamp(window.innerHeight - h - bottomInset, VIEWPORT_PAD, Math.max(VIEWPORT_PAD, window.innerHeight - h - VIEWPORT_PAD))
  };
}

function clampPosition(pos: Position): Position {
  if (typeof window === 'undefined') return pos;
  const { w, h } = mascotSize();
  return {
    x: clamp(pos.x, VIEWPORT_PAD, Math.max(VIEWPORT_PAD, window.innerWidth - w - VIEWPORT_PAD)),
    y: clamp(pos.y, VIEWPORT_PAD, Math.max(VIEWPORT_PAD, window.innerHeight - h - VIEWPORT_PAD))
  };
}

function loadSavedPosition(): Position {
  if (typeof window === 'undefined') return { x: 0, y: 0 };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Position>;
      if (typeof parsed.x === 'number' && typeof parsed.y === 'number' && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
        return clampPosition({ x: parsed.x, y: parsed.y });
      }
    }
  } catch { /* ignore storage errors */ }
  return defaultPosition();
}

export function Companion({
  state,
  open,
  onClick,
  dragging = false,
  bouncing = false,
  onDoubleClick,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel
}: {
  state: CompanionState;
  open: boolean;
  onClick: () => void;
  dragging?: boolean;
  bouncing?: boolean;
  onDoubleClick?: () => void;
  onPointerDown?: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerMove?: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerUp?: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerCancel?: (e: ReactPointerEvent<HTMLButtonElement>) => void;
}) {
  const label = dragging
    ? 'Wheee!'
    : state === 'thinking'
      ? 'Thinking'
      : state === 'listening'
        ? 'Listening'
        : state === 'rescheduling'
          ? 'Adapting'
          : state === 'error'
            ? 'Check in'
            : 'Mr. Motion';

  return (
    <button
      type="button"
      className={`motion-companion ${state}${dragging ? ' dragging' : ''}${bouncing ? ' bouncing' : ''}`}
      aria-label={open ? 'Collapse Mr. Motion conversation (drag to move, double-click to reset)' : 'Open Mr. Motion conversation (drag to move, double-click to reset)'}
      aria-expanded={open}
      title="Click to chat · Drag to move · Double-click to reset"
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      <svg viewBox="0 0 120 130" fill="none" aria-hidden="true">
        <ellipse className="robot-shadow" cx="60" cy="119" rx="26" ry="5" fill="#8e71c9" opacity=".16" />
        <g className="robot-body">
          <path d="M60 25V16" stroke="#9a7bd3" strokeWidth="4" strokeLinecap="round" />
          <circle className="robot-antenna" cx="60" cy="13" r="5" fill={state === 'error' ? '#d96b7c' : dragging ? '#c7a4ff' : '#aa8de7'} />
          <rect x="24" y="28" width="72" height="59" rx="24" fill="#9675d4" />
          <rect x="31" y="35" width="58" height="42" rx="17" fill="#f7f2ff" />
          {dragging ? (
            <g className="robot-eyes-drag">
              <circle cx="48" cy="54" r="6" fill="#7250b0" />
              <circle cx="72" cy="54" r="6" fill="#7250b0" />
              <circle cx="46" cy="52" r="2" fill="#ffffff" />
              <circle cx="70" cy="52" r="2" fill="#ffffff" />
            </g>
          ) : (
            <g className="robot-eyes" fill="#7250b0">
              <rect x="44" y="48" width="8" height="12" rx="4" />
              <rect x="68" y="48" width="8" height="12" rx="4" />
            </g>
          )}
          {dragging ? (
            <ellipse className="robot-mouth-drag" cx="60" cy="67" rx="5" ry="4" fill="#9872cb" />
          ) : (
            <path
              className="robot-mouth"
              d={state === 'error' ? 'M53 69Q60 63 67 69' : 'M53 65Q60 72 67 65'}
              stroke="#9872cb"
              strokeWidth="3"
              strokeLinecap="round"
            />
          )}
          <ellipse cx="39" cy="63" rx="5" ry="2.5" fill="#e5ccf5" />
          <ellipse cx="81" cy="63" rx="5" ry="2.5" fill="#e5ccf5" />
          <rect x="41" y="84" width="38" height="25" rx="12" fill="#aa8be2" />
          <path d="M54 95h12" stroke="#eee3ff" strokeWidth="4" strokeLinecap="round" />
          <path className="robot-arm left" d={dragging ? 'M26 80L15 68' : 'M26 80L18 93'} stroke="#b399e4" strokeWidth="9" strokeLinecap="round" />
          <path className="robot-arm right" d={dragging ? 'M94 80L105 68' : 'M94 80L103 91'} stroke="#b399e4" strokeWidth="9" strokeLinecap="round" />
        </g>
        <g className="robot-sparkles" fill="#b093e3">
          <path d="m15 33 2-6 2 6 6 2-6 2-2 6-2-6-6-2Z" />
          <path d="m102 21 2-5 2 5 5 2-5 2-2 5-2-5-5-2Z" />
          <circle cx="105" cy="58" r="3" />
        </g>
      </svg>
      <span className="companion-label">{label}</span>
    </button>
  );
}

export function CompanionDock({
  state,
  open,
  onToggle,
  bubble
}: {
  state: CompanionState;
  open: boolean;
  onToggle: () => void;
  bubble: ReactNode;
}) {
  const [pos, setPos] = useState<Position>(() => loadSavedPosition());
  const [dragging, setDragging] = useState(false);
  const [bouncing, setBouncing] = useState(false);
  const [bubbleStyle, setBubbleStyle] = useState<{ left: number; top: number; placement: 'above' | 'below' | 'left' | 'right' }>({
    left: 16,
    top: 16,
    placement: 'above'
  });

  const bubbleHostRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const bounceTimerRef = useRef<number | null>(null);

  function triggerBounce() {
    if (bounceTimerRef.current) window.clearTimeout(bounceTimerRef.current);
    setBouncing(false);
    requestAnimationFrame(() => {
      setBouncing(true);
      bounceTimerRef.current = window.setTimeout(() => setBouncing(false), 460);
    });
  }

  useEffect(() => {
    const onResize = () => setPos(prev => clampPosition(prev));
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (bounceTimerRef.current) window.clearTimeout(bounceTimerRef.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const updateBubble = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const { w: mw, h: mh } = mascotSize();
      const el = bubbleHostRef.current?.firstElementChild as HTMLElement | null;
      const bw = Math.min(el?.offsetWidth || 370, vw - VIEWPORT_PAD * 2);
      const bh = Math.min(el?.offsetHeight || 360, vh - VIEWPORT_PAD * 2);

      const spaceAbove = pos.y - VIEWPORT_PAD;
      const spaceBelow = vh - (pos.y + mh) - VIEWPORT_PAD;
      const spaceLeft = pos.x - VIEWPORT_PAD;
      const spaceRight = vw - (pos.x + mw) - VIEWPORT_PAD;

      let placement: 'above' | 'below' | 'left' | 'right' = 'above';
      let left = pos.x + mw - bw;
      let top = pos.y - bh - BUBBLE_GAP;

      if (spaceAbove >= bh + BUBBLE_GAP || (spaceAbove >= Math.min(260, bh) && spaceAbove >= spaceBelow)) {
        placement = 'above';
        left = pos.x + mw / 2 - bw / 2;
        if (pos.x + mw > vw - 140) left = pos.x + mw - bw;
        else if (pos.x < 140) left = pos.x;
        top = pos.y - bh - BUBBLE_GAP;
      } else if (spaceBelow >= bh + BUBBLE_GAP || spaceBelow >= Math.min(240, bh)) {
        placement = 'below';
        left = pos.x + mw / 2 - bw / 2;
        if (pos.x + mw > vw - 140) left = pos.x + mw - bw;
        else if (pos.x < 140) left = pos.x;
        top = pos.y + mh + BUBBLE_GAP;
      } else if (spaceLeft >= spaceRight) {
        placement = 'left';
        left = pos.x - bw - BUBBLE_GAP;
        top = pos.y + mh / 2 - bh / 2;
      } else {
        placement = 'right';
        left = pos.x + mw + BUBBLE_GAP;
        top = pos.y + mh / 2 - bh / 2;
      }

      setBubbleStyle({
        left: clamp(left, VIEWPORT_PAD, Math.max(VIEWPORT_PAD, vw - bw - VIEWPORT_PAD)),
        top: clamp(top, VIEWPORT_PAD, Math.max(VIEWPORT_PAD, vh - bh - VIEWPORT_PAD)),
        placement
      });
    };

    updateBubble();
    const el = bubbleHostRef.current?.firstElementChild as HTMLElement | null;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateBubble);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pos, open, state]);

  function onPointerDown(e: ReactPointerEvent<HTMLButtonElement>) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, originX: pos.x, originY: pos.y, moved: false };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  }

  function onPointerMove(e: ReactPointerEvent<HTMLButtonElement>) {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
      d.moved = true;
      setDragging(true);
    }
    if (d.moved) {
      setPos(clampPosition({ x: d.originX + dx, y: d.originY + dy }));
    }
  }

  function finishDrag(e: ReactPointerEvent<HTMLButtonElement>) {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (d.moved) {
      suppressClickRef.current = true;
      const finalPos = clampPosition({ x: d.originX + (e.clientX - d.startX), y: d.originY + (e.clientY - d.startY) });
      setPos(finalPos);
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(finalPos)); } catch { /* ignore */ }
      setDragging(false);
      triggerBounce();
    }
  }

  function handleClick() {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onToggle();
  }

  function handleDoubleClick() {
    const resetPos = defaultPosition();
    setPos(resetPos);
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
    triggerBounce();
  }

  return (
    <>
      <div
        ref={bubbleHostRef}
        className={`companion-bubble-anchor placement-${bubbleStyle.placement}`}
        style={{ left: bubbleStyle.left, top: bubbleStyle.top }}
      >
        {bubble}
      </div>
      <div
        className={`companion-dock${dragging ? ' is-dragging' : ''}`}
        style={{ left: pos.x, top: pos.y }}
      >
        <Companion
          state={state}
          open={open}
          dragging={dragging}
          bouncing={bouncing}
          onClick={handleClick}
          onDoubleClick={handleDoubleClick}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
        />
      </div>
    </>
  );
}
