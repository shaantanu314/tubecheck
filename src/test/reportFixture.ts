import type { RiskResult, SignalBreakdown, SignalId, VideoPlan } from "@/lib/risk";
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

const LABELS: Record<SignalId, string> = {
  titleTemplate: "Title template",
  descriptionBoilerplate: "Description boilerplate",
  durationUniformity: "Same-length videos",
  transcriptDuplicate: "Repeated script",
  lowNarration: "Low narration",
  uploadBurst: "Upload burst",
  aiPersonaSensitive: "AI persona on sensitive topics",
  reusedMarkers: "Reused-content wording",
  shockTheme: "Repeated shock theme",
  thumbnailTemplate: "Templated thumbnails",
};

/** Only the title-template signal had data; it added `points` of the possible 100. */
function breakdown(points: number, fired: boolean): SignalBreakdown[] {
  return (Object.keys(LABELS) as SignalId[]).map((signal) =>
    signal === "titleTemplate"
      ? { signal, label: LABELS[signal], status: fired ? "fired" : "clear", points, maxPoints: 100 }
      : { signal, label: LABELS[signal], status: "no-data", points: 0, maxPoints: 0, unlockedBy: "Add caption files for this video." },
  );
}

const planOf = (fixFirst: SignalId[], scoreAfter: number, levelAfter: VideoPlan["levelAfter"]): VideoPlan => ({
  fixFirst,
  scoreAfter,
  levelAfter,
});

// Hand-written fixture, already in the riskiest-first order scoreChannel returns.
export const result: RiskResult = {
  videos: [
    {
      videoId: "vid00000001",
      score: 72,
      level: "high",
      reasons: [
        {
          signal: "titleTemplate",
          strength: 0.9,
          message: "5 of your 8 videos are titled with the same pattern.",
          fix: "Rewrite the title.",
          evidence: {
            signal: "titleTemplate",
            pattern: "top # * you didnt know",
            count: 5,
            total: 8,
            examples: [{ videoId: "vid00000003", title: "Top 7 *Dogs* You Didn't Know" }],
            distinct: ["facts"],
          },
        },
      ],
      breakdown: breakdown(72, true),
      plan: planOf(["titleTemplate"], 0, "low"),
      inReviewerSet: true,
      reviewerReasons: ["most viewed"],
    },
    {
      videoId: "vid00000002",
      score: 40,
      level: "medium",
      reasons: [],
      breakdown: breakdown(0, false),
      plan: planOf([], 40, "medium"),
      inReviewerSet: true,
      reviewerReasons: ["newest"],
    },
    {
      videoId: "vid00000003",
      score: 5,
      level: "low",
      reasons: [],
      breakdown: breakdown(0, false),
      plan: planOf([], 5, "low"),
      inReviewerSet: false,
      reviewerReasons: [],
    },
  ],
  summary: {
    overallLevel: "high",
    overallScore: 56,
    findings: [
      {
        signal: "titleTemplate",
        headline: "5 of your 8 videos share the title pattern “top [number] […] you didnt know”.",
        formatNote: "Only your long-form videos are affected (5 of 6).",
        examples: ["vid00000001"],
        videosAffected: 1,
      },
    ],
    levels: [
      { level: "low", from: 0, to: 29 },
      { level: "medium", from: 30, to: 54 },
      { level: "high", from: 55, to: 100 },
    ],
    scoreExplanation:
      "Each video gets 0–100 from the signals we could check. The overall score is the average of the 2 videos a reviewer is most likely to open first.",
    signalBreakdown: [
      { signal: "titleTemplate", label: "Title template", weight: 25, videosFired: 1, videosChecked: 3, averageStrength: 0.9 },
    ],
    plan: [
      {
        signal: "titleTemplate",
        headline: "Many titles follow the same template",
        action: "Rewrite the title so it describes this episode, not the series template.",
        videosAffected: 1,
        startWith: ["vid00000001"],
        scoreAfter: 20,
        levelAfter: "low",
      },
    ],
    avoid: [{ signal: "titleTemplate", text: "Don't build more than 2 titles from the same template; make each title describe that video's own topic." }],
    inputsUsed: ["uploads", "captions"],
    inputsNote: "Based on public upload data, caption files. Add a Studio export for a more accurate result.",
  },
};
