/**
 * Shared types and zod schemas for the AI analysis (POST /api/analyze).
 *
 * Pure TypeScript with no Node, DB or network imports, so the browser can build the request body from the
 * report and the server can validate it with the very same schema. No secret is referenced here.
 */
import { z } from "zod";
import { evidenceLines } from "./evidence";
import type { ReportRow } from "./report";
import type { Level, SignalId } from "./risk";

export const AI_LIMITS = {
  maxVideos: 30,
  titleChars: 200,
  descriptionChars: 600,
  captionChars: 1500,
  maxReasons: 6,
  maxEvidenceLines: 8,
  evidenceLineChars: 300,
  messageChars: 400,
  /**
   * Largest request body we read, in bytes. The limits above count characters, but a body is measured in bytes
   * (3 per character in Devanagari, for example), so this leaves room for a full 30-video request in any script.
   * Vercel itself caps request bodies at 4.5 MB.
   */
  maxBodyBytes: 1_000_000,
} as const;

const SIGNALS = [
  "titleTemplate",
  "descriptionBoilerplate",
  "durationUniformity",
  "transcriptDuplicate",
  "lowNarration",
  "uploadBurst",
  "aiPersonaSensitive",
  "reusedMarkers",
  "shockTheme",
  "thumbnailTemplate",
] as const satisfies readonly SignalId[];

const requestVideoSchema = z.object({
  videoId: z.string().trim().min(1).max(32),
  title: z.string().max(AI_LIMITS.titleChars),
  description: z.string().max(AI_LIMITS.descriptionChars),
  durationSec: z.number().int().min(0).max(1_000_000),
  publishedAt: z.string().max(40),
  isShort: z.boolean(),
  score: z.number().int().min(0).max(100),
  level: z.enum(["low", "medium", "high"]),
  reasons: z
    .array(
      z.object({
        signal: z.enum(SIGNALS),
        message: z.string().max(AI_LIMITS.messageChars),
        evidence: z.array(z.string().max(AI_LIMITS.evidenceLineChars)).max(AI_LIMITS.maxEvidenceLines),
      }),
    )
    .max(AI_LIMITS.maxReasons),
  /** Caption text the creator loaded in their browser, only present when they clicked the AI button. */
  captionExcerpt: z.string().max(AI_LIMITS.captionChars).optional(),
});

export const analyzeRequestSchema = z.object({
  /** The channel the videos belong to. The server uses it to count the free deep audit (5 videos per channel per 30 days). */
  channelId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  channelTitle: z.string().trim().min(1).max(AI_LIMITS.titleChars),
  videos: z.array(requestVideoSchema).min(1).max(AI_LIMITS.maxVideos),
});

export type AnalyzeRequest = z.infer<typeof analyzeRequestSchema>;
export type AnalyzeVideo = AnalyzeRequest["videos"][number];

// ---------------------------------------------------------------------------
// Model output
// ---------------------------------------------------------------------------

/** Lenient on length (models drift), strict on shape. Over-long lists are trimmed after validation. */
export const analysisSchema = z.object({
  videos: z
    .array(
      z.object({
        videoId: z.string().min(1).max(32),
        assessment: z.string().trim().min(1).max(1500),
        changes: z.array(z.string().trim().min(1).max(400)).min(1).max(6),
      }),
    )
    .max(AI_LIMITS.maxVideos),
  summary: z.object({
    patterns: z
      .array(z.object({ title: z.string().trim().min(1).max(160), detail: z.string().trim().min(1).max(800) }))
      .min(1)
      .max(8),
    plan: z.array(z.string().trim().min(1).max(500)).min(1).max(10),
    /** Says so when the data was too thin to conclude much. Empty when it was enough. */
    dataNote: z.string().trim().max(500),
  }),
});

export type Analysis = {
  videos: { videoId: string; assessment: string; changes: string[] }[];
  summary: { patterns: { title: string; detail: string }[]; plan: string[]; dataNote: string };
};

/** JSON Schema sent to the provider as `response_format` (strict). Mirrors `analysisSchema`. */
export const ANALYSIS_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["videos", "summary"],
  properties: {
    videos: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["videoId", "assessment", "changes"],
        properties: {
          videoId: { type: "string" },
          assessment: { type: "string" },
          changes: { type: "array", items: { type: "string" } },
        },
      },
    },
    summary: {
      type: "object",
      additionalProperties: false,
      required: ["patterns", "plan", "dataNote"],
      properties: {
        patterns: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["title", "detail"],
            properties: { title: { type: "string" }, detail: { type: "string" } },
          },
        },
        plan: { type: "array", items: { type: "string" } },
        dataNote: { type: "string" },
      },
    },
  },
} as const;

// ---------------------------------------------------------------------------
// Building the request in the browser
// ---------------------------------------------------------------------------

const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/**
 * Turns the (riskiest-first) report rows into the request body: at most 30 videos with title, a truncated
 * description, length, date, the reasons and their evidence, and caption text only for videos that have it.
 */
export function buildAnalyzeRequest(args: {
  channelId?: string;
  channelTitle: string;
  rows: readonly ReportRow[];
  /** videoId → caption text the creator loaded in this browser session. */
  captionTexts?: Readonly<Record<string, string>>;
}): AnalyzeRequest {
  const videos: AnalyzeVideo[] = args.rows.slice(0, AI_LIMITS.maxVideos).map(({ upload, risk }) => {
    const caption = args.captionTexts?.[upload.videoId]?.trim();
    return {
      videoId: upload.videoId,
      title: cut(upload.title, AI_LIMITS.titleChars),
      description: cut(upload.description.trim(), AI_LIMITS.descriptionChars),
      durationSec: Math.max(0, Math.round(upload.durationSec)),
      publishedAt: upload.publishedAt.slice(0, 40),
      isShort: upload.isShort,
      score: Math.round(risk.score),
      level: risk.level satisfies Level,
      reasons: risk.reasons.slice(0, AI_LIMITS.maxReasons).map((r) => ({
        signal: r.signal,
        message: cut(r.message, AI_LIMITS.messageChars),
        evidence: evidenceLines(r.evidence)
          .slice(0, AI_LIMITS.maxEvidenceLines)
          .map((l) => cut(l, AI_LIMITS.evidenceLineChars)),
      })),
      ...(caption ? { captionExcerpt: cut(caption, AI_LIMITS.captionChars) } : {}),
    };
  });
  return { ...(args.channelId ? { channelId: args.channelId } : {}), channelTitle: cut(args.channelTitle.trim() || "Channel", AI_LIMITS.titleChars), videos };
}
