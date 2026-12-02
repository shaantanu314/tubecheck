/**
 * YouTube Studio "Table data.csv" parsing for Tube Check. Pure TypeScript: no Node, DB or network imports.
 * It runs in the browser only, so the creator's private analytics never leave the device.
 */
import type { StudioMetrics } from "./risk";
import { normalize } from "./similarity";

export const MAX_STUDIO_CSV_BYTES = 5 * 1024 * 1024; // 5 MB

export type StudioRow = {
  /** Video ID from the "Content" column; empty when the export has no ID column. */
  videoId: string;
  title: string;
  watchHours: number;
  views: number;
};

export type StudioParseResult =
  | { ok: true; rows: StudioRow[]; unrecognisedColumns: string[] }
  | { ok: false; error: string };

// ---------------------------------------------------------------------------
// CSV tokenizer (RFC 4180: quoted fields, "" escapes, commas and newlines inside quotes, CRLF, BOM)
// ---------------------------------------------------------------------------

function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

// ---------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------

type Field = "videoId" | "title" | "watchHours" | "views" | "ignored";

/** Header aliases, compared lowercase with whitespace collapsed. Studio's wording changes between UI versions. */
const ALIASES: Record<Exclude<Field, "ignored">, string[]> = {
  videoId: ["content", "video", "video id", "videoid", "video_id"],
  title: ["video title", "title", "video name"],
  watchHours: ["watch time (hours)", "watch time hours", "watch time", "watch time (hrs)", "watch hours"],
  views: ["views", "view count"],
};

/** Columns we recognise but don't need. Not reported as unrecognised. */
const KNOWN_IGNORED = [
  "average view duration",
  "avg view duration",
  "avg. view duration",
  "video publish time",
  "publish time",
  "video publish date",
  "duration",
];

function headerKey(h: string): string {
  return h.replace(/\s+/g, " ").trim().toLowerCase();
}

function classify(header: string): Field | null {
  const key = headerKey(header);
  for (const field of Object.keys(ALIASES) as (keyof typeof ALIASES)[]) {
    if (ALIASES[field].includes(key)) return field;
  }
  return KNOWN_IGNORED.includes(key) ? "ignored" : null;
}

/** "1,234.5" -> 1234.5; blanks and dashes -> 0; anything else non-numeric -> 0. */
function toNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const n = Number(raw.replace(/[,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function isTotal(value: string | undefined): boolean {
  return (value ?? "").trim().toLowerCase() === "total";
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function validateStudioFile(file: { name: string; size: number }): string | null {
  if (!/\.csv$/i.test(file.name)) return "This isn't a .csv file. Export the Content table from YouTube Studio.";
  if (file.size === 0) return "This file is empty.";
  if (file.size > MAX_STUDIO_CSV_BYTES) return "This file is larger than 5 MB.";
  return null;
}

export function parseStudioCsv(text: string): StudioParseResult {
  const table = parseCsv(text);
  if (table.length === 0) return { ok: false, error: "This file is empty." };

  const [header, ...body] = table;
  const fields = header.map(classify);
  const idCol = fields.indexOf("videoId");
  const titleCol = fields.indexOf("title");
  const watchCol = fields.indexOf("watchHours");
  const viewsCol = fields.indexOf("views");

  if (watchCol === -1 || (idCol === -1 && titleCol === -1)) {
    return {
      ok: false,
      error:
        "We couldn't find the video and watch time columns. Export the Content table from YouTube Studio " +
        "(Analytics → Advanced mode → Content → Export → Comma-separated values) and add the Table data.csv file.",
    };
  }

  const unrecognisedColumns = header.filter((h, i) => fields[i] === null && h.trim() !== "").map((h) => h.trim());

  const rows: StudioRow[] = [];
  for (const cells of body) {
    const id = idCol === -1 ? "" : (cells[idCol] ?? "").trim();
    const title = titleCol === -1 ? "" : (cells[titleCol] ?? "").trim();
    if (isTotal(id) || isTotal(title)) continue; // the "Total" summary row
    if (id === "" && title === "") continue;
    rows.push({
      videoId: id,
      title,
      watchHours: toNumber(cells[watchCol]),
      views: viewsCol === -1 ? 0 : toNumber(cells[viewsCol]),
    });
  }

  if (rows.length === 0) return { ok: false, error: "No videos found in this file." };
  return { ok: true, rows, unrecognisedColumns };
}

type UploadRef = { videoId: string; title: string };

export type StudioJoin = {
  /** One entry per upload that has a matching row, in the same shape the risk scorer takes. */
  metrics: StudioMetrics[];
  /** Rows that matched no upload. */
  unmatched: StudioRow[];
  /** Sum of watch hours over all rows (the denominator for `watchShare`). */
  totalWatchHours: number;
};

/**
 * Matches rows to uploads by video ID, falling back to an exact normalized title (each upload is used once).
 * `watchShare` is the percentage of the total watch hours of all rows, so shares sum to ~100 when every row matches.
 */
export function joinStudioToUploads(rows: readonly StudioRow[], uploads: readonly UploadRef[]): StudioJoin {
  const totalWatchHours = rows.reduce((sum, r) => sum + r.watchHours, 0);
  const byId = new Map(uploads.map((u) => [u.videoId, u]));
  const byTitle = new Map<string, UploadRef | null>();
  for (const u of uploads) {
    const key = normalize(u.title);
    if (key === "") continue;
    byTitle.set(key, byTitle.has(key) ? null : u); // ambiguous titles never match
  }

  const used = new Set<string>();
  const hours = new Map<string, number>();
  const unmatched: StudioRow[] = [];
  for (const row of rows) {
    let target = row.videoId ? byId.get(row.videoId) : undefined;
    if (!target) {
      const key = normalize(row.title);
      const candidate = key === "" ? undefined : byTitle.get(key);
      if (candidate && !used.has(candidate.videoId)) target = candidate;
    }
    if (!target) {
      unmatched.push(row);
      continue;
    }
    used.add(target.videoId);
    hours.set(target.videoId, (hours.get(target.videoId) ?? 0) + row.watchHours);
  }

  const metrics: StudioMetrics[] = [];
  for (const [videoId, h] of hours) {
    metrics.push({ videoId, watchShare: totalWatchHours > 0 ? (h / totalWatchHours) * 100 : 0 });
  }
  return { metrics, unmatched, totalWatchHours };
}
