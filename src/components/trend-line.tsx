/**
 * A small line across saved scans (oldest to newest) with a text alternative; colour is never the only signal.
 * `domain` fixes the vertical range (e.g. 0–100 for health); otherwise it fits the values.
 */
export function TrendLine({
  values,
  label,
  domain,
  width = 120,
  height = 32,
}: {
  values: readonly number[];
  label: string;
  domain?: readonly [number, number];
  width?: number;
  height?: number;
}) {
  const pad = 4;
  const lo = domain ? domain[0] : Math.min(...values);
  const hi = domain ? domain[1] : Math.max(...values);
  const span = hi - lo || 1;
  const x = (i: number) => (values.length === 1 ? width / 2 : pad + (i * (width - 2 * pad)) / (values.length - 1));
  const y = (v: number) => height - pad - ((Math.max(lo, Math.min(hi, v)) - lo) / span) * (height - 2 * pad);
  const last = values.length - 1;
  return (
    <svg
      role="img"
      aria-label={`${label}, oldest to newest: ${values.join(", ")}`}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className="h-auto max-w-full shrink-0 text-accent-text"
    >
      {values.length > 1 && (
        <polyline
          points={values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {values.length > 0 && <circle cx={x(last)} cy={y(values[last])} r="2.8" fill="currentColor" />}
    </svg>
  );
}
