/** A tiny score history line (0–100, oldest to newest). Has a text alternative; colour is never the only signal. */
export function Sparkline({ scores, width = 96, height = 28 }: { scores: readonly number[]; width?: number; height?: number }) {
  const pad = 3;
  const label = `Score history, oldest to newest: ${scores.join(", ")}`;
  const x = (i: number) => (scores.length === 1 ? width / 2 : pad + (i * (width - 2 * pad)) / (scores.length - 1));
  const y = (s: number) => height - pad - (Math.max(0, Math.min(100, s)) / 100) * (height - 2 * pad);
  const points = scores.map((s, i) => `${x(i).toFixed(1)},${y(s).toFixed(1)}`).join(" ");
  const last = scores.length - 1;
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${width} ${height}`} width={width} height={height} className="shrink-0 text-accent-text">
      {scores.length > 1 && <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />}
      {scores.length > 0 && <circle cx={x(last)} cy={y(scores[last])} r="2.6" fill="currentColor" />}
    </svg>
  );
}
