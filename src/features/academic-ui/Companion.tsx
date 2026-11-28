export type CompanionState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'rescheduling' | 'celebrating' | 'error';

export function Companion({ state, open, onClick }: { state: CompanionState; open: boolean; onClick: () => void }) {
  const label =
    state === 'thinking'
      ? 'Thinking'
      : state === 'listening'
        ? 'Listening'
        : state === 'rescheduling'
          ? 'Adapting'
          : state === 'error'
            ? 'Check in'
            : 'Motion';

  return (
    <button
      className={`motion-companion ${state}`}
      aria-label={open ? 'Collapse companion conversation' : 'Open companion conversation'}
      aria-expanded={open}
      onClick={onClick}
    >
      <svg viewBox="0 0 120 130" fill="none" aria-hidden="true">
        <ellipse className="robot-shadow" cx="60" cy="119" rx="26" ry="5" fill="#8e71c9" opacity=".16" />
        <g className="robot-body">
          <path d="M60 25V16" stroke="#9a7bd3" strokeWidth="4" strokeLinecap="round" />
          <circle className="robot-antenna" cx="60" cy="13" r="5" fill={state === 'error' ? '#d96b7c' : '#aa8de7'} />
          <rect x="24" y="28" width="72" height="59" rx="24" fill="#9675d4" />
          <rect x="31" y="35" width="58" height="42" rx="17" fill="#f7f2ff" />
          <g className="robot-eyes" fill="#7250b0">
            <rect x="44" y="48" width="8" height="12" rx="4" />
            <rect x="68" y="48" width="8" height="12" rx="4" />
          </g>
          <path
            className="robot-mouth"
            d={state === 'error' ? 'M53 69Q60 63 67 69' : 'M53 65Q60 72 67 65'}
            stroke="#9872cb"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <ellipse cx="39" cy="63" rx="5" ry="2.5" fill="#e5ccf5" />
          <ellipse cx="81" cy="63" rx="5" ry="2.5" fill="#e5ccf5" />
          <rect x="41" y="84" width="38" height="25" rx="12" fill="#aa8be2" />
          <path d="M54 95h12" stroke="#eee3ff" strokeWidth="4" strokeLinecap="round" />
          <path className="robot-arm left" d="M26 80L18 93" stroke="#b399e4" strokeWidth="9" strokeLinecap="round" />
          <path className="robot-arm right" d="M94 80L103 91" stroke="#b399e4" strokeWidth="9" strokeLinecap="round" />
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
