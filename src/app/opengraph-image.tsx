import { ImageResponse } from "next/og";

export const alt = "Tube Check — will your videos trip YouTube's reused content review?";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          gap: 36,
          padding: 80,
          color: "#f1f1f1",
          background: "linear-gradient(135deg, #3a0a10 0%, #0f0f0f 55%, #2e2006 100%)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          <svg width="120" height="120" viewBox="0 0 64 64">
            <defs>
              <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#ff2a45" />
                <stop offset="1" stopColor="#a80016" />
              </linearGradient>
            </defs>
            <rect width="64" height="64" rx="16" fill="url(#g)" />
            <circle cx="29" cy="29" r="14" fill="none" stroke="#fff" strokeWidth="5" />
            <path d="M25 22.5 36 29 25 35.5Z" fill="#fff" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
            <path d="m40 40 11 11" stroke="#fff" strokeWidth="6" strokeLinecap="round" />
          </svg>
          <div style={{ fontSize: 72, fontWeight: 700 }}>Tube Check</div>
        </div>
        <div style={{ fontSize: 60, fontWeight: 700, lineHeight: 1.15, maxWidth: 980 }}>
          Will your videos trip YouTube&apos;s reused content review?
        </div>
        <div style={{ fontSize: 30, color: "#aaaaaa" }}>
          Find out before you apply or appeal. Not affiliated with YouTube.
        </div>
      </div>
    ),
    size,
  );
}
