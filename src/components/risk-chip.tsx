import type { Level } from "@/lib/risk";
import { LEVEL_LABEL } from "@/lib/scan";

const styles: Record<Level, string> = {
  low: "bg-risk-low-soft text-risk-low",
  medium: "bg-risk-medium-soft text-risk-medium",
  high: "bg-risk-high-soft text-risk-high",
};

const icons: Record<Level, React.ReactNode> = {
  low: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  medium: <path d="M12 4 3 19h18L12 4zM12 10v4M12 17h.01" />,
  high: <path d="M6 21V4M6 5h12l-2.5 4L18 13H6" />,
};

/** Risk level as icon + label, so it never relies on colour alone. */
export function RiskChip({ level, className = "" }: { level: Level; className?: string }) {
  return (
    <span
      data-risk-chip
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${styles[level]} ${className}`}
    >
      <svg aria-hidden viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        {icons[level]}
      </svg>
      {LEVEL_LABEL[level]}
    </span>
  );
}
