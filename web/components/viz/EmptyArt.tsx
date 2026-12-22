// Small illustrations for empty states, built from simple shapes. Decorative.

export type EmptyArtKind = "inbox" | "chart" | "calendar" | "search" | "done" | "chat" | "cards";

export function EmptyArt({ kind = "inbox", size = 96 }: { kind?: EmptyArtKind; size?: number }) {
  return (
    <svg className="empty-illus" width={size} height={size} viewBox="0 0 96 96" aria-hidden="true" focusable="false">
      <circle className="ill-a" cx="48" cy="50" r="40" />
      <circle className="ill-c" cx="78" cy="22" r="8" />
      <circle className="ill-b" cx="16" cy="74" r="6" />
      {kind === "chart" ? (
        <g>
          <rect className="ill-fg" x="24" y="30" width="48" height="38" rx="8" />
          <rect x="32" y="50" width="6" height="12" rx="2" fill="var(--cat-transport)" />
          <rect x="42" y="42" width="6" height="20" rx="2" fill="var(--cat-home)" />
          <rect x="52" y="46" width="6" height="16" rx="2" fill="var(--cat-food)" />
          <rect x="62" y="38" width="6" height="24" rx="2" fill="var(--cat-leisure)" />
        </g>
      ) : kind === "calendar" ? (
        <g>
          <rect className="ill-fg" x="24" y="28" width="48" height="42" rx="8" />
          <rect x="24" y="28" width="48" height="11" rx="6" fill="var(--c-spend)" />
          {[0, 1, 2, 3].map((i) => (
            <circle key={i} cx={33 + i * 10} cy={50} r={3} fill="var(--fill)" />
          ))}
          <circle cx={43} cy={60} r={3.5} fill="var(--c-income)" />
          <circle cx={53} cy={60} r={3} fill="var(--fill)" />
        </g>
      ) : kind === "search" ? (
        <g>
          <circle className="ill-fg" cx="44" cy="46" r="16" />
          <circle cx="44" cy="46" r="16" fill="none" className="ill-line" strokeWidth="4" />
          <path d="M56 58l12 12" className="ill-line" strokeWidth="6" strokeLinecap="round" />
        </g>
      ) : kind === "done" ? (
        <g>
          <circle cx="48" cy="50" r="22" fill="var(--c-income)" />
          <path d="M38 50l7 7 13-14" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      ) : kind === "chat" ? (
        <g>
          <rect className="ill-fg" x="22" y="30" width="40" height="26" rx="13" />
          <rect x="38" y="46" width="38" height="24" rx="12" fill="var(--accent)" opacity="0.85" />
          <circle cx="50" cy="58" r="2.5" fill="#fff" />
          <circle cx="57" cy="58" r="2.5" fill="#fff" />
          <circle cx="64" cy="58" r="2.5" fill="#fff" />
        </g>
      ) : kind === "cards" ? (
        <g>
          <rect x="22" y="32" width="46" height="30" rx="6" fill="var(--cat-leisure)" transform="rotate(-8 45 47)" />
          <rect x="28" y="38" width="46" height="30" rx="6" fill="var(--cat-home)" />
          <rect x="34" y="58" width="14" height="4" rx="2" fill="#fff" opacity="0.8" />
        </g>
      ) : (
        <g>
          <rect className="ill-fg" x="22" y="32" width="52" height="36" rx="8" />
          <path d="M22 50h14l4 7h16l4-7h14" fill="none" className="ill-line" strokeWidth="3" strokeLinejoin="round" />
        </g>
      )}
    </svg>
  );
}
