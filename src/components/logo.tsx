import { useId } from "react";

type LogoProps = {
  /** `mark` = icon only, `full` = icon + "Tube Check" wordmark */
  variant?: "mark" | "full";
  className?: string;
};

/**
 * Tube Check logo: a magnifier (checking) around a small play-style triangle,
 * on a rounded indigo→teal square. Original artwork, deliberately not YouTube's logo or red.
 */
export function Logo({ variant = "full", className }: LogoProps) {
  const gid = useId();
  const full = variant === "full";
  return (
    <span
      role="img"
      aria-label="Tube Check"
      className={`inline-flex items-center gap-2.5 ${className ?? ""}`}
    >
      <svg
        aria-hidden
        focusable="false"
        viewBox="0 0 64 64"
        className="h-9 w-9 shrink-0"
      >
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" style={{ stopColor: "var(--primary)" }} />
            <stop offset="1" style={{ stopColor: "var(--accent)" }} />
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="16" fill={`url(#${gid})`} />
        <circle cx="29" cy="29" r="14" fill="none" stroke="#fff" strokeWidth="5" />
        <path d="M25 22.5 36 29 25 35.5Z" fill="#fff" strokeLinejoin="round" stroke="#fff" strokeWidth="2" />
        <path d="m40 40 11 11" stroke="#fff" strokeWidth="6" strokeLinecap="round" />
      </svg>
      {full && (
        <span aria-hidden className="text-lg font-semibold tracking-tight text-foreground">
          Tube<span className="text-link">Check</span>
        </span>
      )}
    </span>
  );
}
