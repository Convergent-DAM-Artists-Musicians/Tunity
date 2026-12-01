/** Tunity's headphones-and-note mark plus wordmark, after the design team's logo. */
export function Logo({ size = 40, wordmark = true }: { size?: number; wordmark?: boolean }) {
  return (
    <span className="logo" style={{ fontSize: size * 0.62 }}>
      <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <path d="M8 27v-5a16 16 0 0 1 32 0v5" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" />
        <rect x="5" y="25" width="9" height="13" rx="4" fill="currentColor" />
        <rect x="34" y="25" width="9" height="13" rx="4" fill="currentColor" />
        <path d="M25 18v15" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        <ellipse cx="21.5" cy="34" rx="4.5" ry="3.5" fill="currentColor" />
        <path d="M25 18c3 1 5 3 6 6" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        <path d="M24 41v4" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      {wordmark && <span className="logo-word">unity</span>}
    </span>
  );
}


export function HeroStaff() {
  return (
    <svg className="hero-staff" viewBox="0 0 1000 180" preserveAspectRatio="none" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <path key={i} d={`M0 ${48 + i * 22} C 250 ${18 + i * 22}, 520 ${92 + i * 22}, 1000 ${30 + i * 22}`} />
      ))}
      <text x="40" y="150" className="clef">𝄞</text>
      <text x="118" y="96" className="time">4</text>
      <text x="118" y="140" className="time">4</text>
      <text x="800" y="96" className="note">♪</text>
      <text x="850" y="150" className="note">♫</text>
      <text x="920" y="110" className="note">♪</text>
    </svg>
  );
}
