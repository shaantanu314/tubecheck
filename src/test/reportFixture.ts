import type { RiskResult } from "@/lib/risk";
import type { Upload } from "@/lib/youtube";

export const uploads: Upload[] = [
  {
    videoId: "vid00000001",
    title: "Top 10 [facts] you didn't know",
    description: "d",
    publishedAt: "2026-01-01T00:00:00Z",
    durationSec: 600,
    viewCount: 1000,
    thumbnailUrl: "https://i.ytimg.com/vi/vid00000001/mqdefault.jpg",
    isShort: false,
  },
  {
    videoId: "vid00000002",
    title: "Quick tip",
    description: "d",
    publishedAt: "2026-01-02T00:00:00Z",
    durationSec: 30,
    viewCount: 50,
    thumbnailUrl: "",
    isShort: true,
  },
  {
    videoId: "vid00000003",
    title: "A calm one",
    description: "d",
    publishedAt: "2026-01-03T00:00:00Z",
    durationSec: 900,
    viewCount: 10,
    thumbnailUrl: "",
    isShort: false,
  },
];

// Hand-written fixture, already in the riskiest-first order scoreChannel returns.
export const result: RiskResult = {
  videos: [
    {
      videoId: "vid00000001",
      score: 72,
      level: "high",
      reasons: [
        { signal: "titleTemplate", strength: 0.9, message: "5 videos on this channel share this title template.", fix: "Rewrite the title." },
      ],
      inReviewerSet: true,
      reviewerReasons: ["most viewed"],
    },
    { videoId: "vid00000002", score: 40, level: "medium", reasons: [], inReviewerSet: true, reviewerReasons: ["newest"] },
    { videoId: "vid00000003", score: 5, level: "low", reasons: [], inReviewerSet: false, reviewerReasons: [] },
  ],
  summary: {
    overallLevel: "high",
    overallScore: 56,
    topIssues: ["Many titles follow the same template (3 of 3 videos)."],
    inputsUsed: ["uploads", "captions"],
    inputsNote: "Based on public upload data, caption files. Add a Studio export for a more accurate result.",
  },
};
