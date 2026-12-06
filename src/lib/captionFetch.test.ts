import { describe, expect, it, vi } from "vitest";
import { deriveCaptionMetrics } from "./captions";
import {
  chooseTrack,
  createCaptionFetcher,
  MAX_TRANSCRIPT_CHARS,
  type CaptionTrack,
  type TranscriptDoc,
  type TranscriptStore,
} from "./captionFetch";
import { createUserBudget, TranscriptLimitError, UserBudgetError } from "./captionLimits";
import { createQuotaLedger } from "./quota";
import { YtConnectError, type YoutubeAccount } from "./youtubeAccount";
import { memoryQuotaStore } from "@/test/quota";

const NOW = Date.parse("2026-12-05T20:00:00Z");
const UC = "UCabcdefghijklmnopqrstuv";
const V1 = "aaaaaaaaaa1";
const V2 = "aaaaaaaaaa2";
const V3 = "aaaaaaaaaa3";

const track = (over: Partial<CaptionTrack> = {}): CaptionTrack => ({
  id: "t1",
  etag: "e1",
  language: "en",
  trackKind: "standard",
  status: "serving",
  isDraft: false,
  lastUpdated: "2026-11-01T00:00:00Z",
  ...over,
});

describe("chooseTrack", () => {
  it("prefers the creator's captions in the video's language over auto-generated ones", () => {
    const r = chooseTrack([track({ id: "asr", trackKind: "ASR" }), track({ id: "man" })], "en-US");
    expect(r).toMatchObject({ kind: "manual", track: { id: "man" } });
  });

  it("prefers auto-generated captions over a manual track in another language", () => {
    const r = chooseTrack([track({ id: "de", language: "de" }), track({ id: "asr", trackKind: "ASR" })], "en");
    expect(r).toMatchObject({ kind: "auto", track: { id: "asr" } });
  });

  it("falls back to any usable track, newest first, when there is nothing better", () => {
    const r = chooseTrack([track({ id: "old", language: "de" }), track({ id: "new", language: "fr", lastUpdated: "2026-12-01T00:00:00Z" })], "en");
    expect(r?.track.id).toBe("new");
  });

  it("skips drafts, forced and failed tracks", () => {
    expect(chooseTrack([track({ isDraft: true }), track({ id: "f", trackKind: "forced" }), track({ id: "x", status: "failed" })], "en")).toBeNull();
    expect(chooseTrack([], "en")).toBeNull();
  });

  it("uses the auto-generated track's language as the spoken language when the video's is unknown", () => {
    const r = chooseTrack([track({ id: "fr", language: "fr" }), track({ id: "en", language: "en" }), track({ id: "asr", trackKind: "ASR", language: "en" })], null);
    expect(r?.track.id).toBe("en");
  });

  it("among several auto-generated tracks prefers the spoken language", () => {
    const r = chooseTrack([track({ id: "asr-de", trackKind: "ASR", language: "de" }), track({ id: "asr-en", trackKind: "ASR", language: "en" })], "en");
    expect(r?.track.id).toBe("asr-en");
  });
});

// ---------------------------------------------------------------------------

const VTT = (words: string) => `WEBVTT\n\n00:00:00.000 --> 00:00:10.000\n${words}\n`;

type Scenario = {
  videos?: Record<string, { channelId?: string; lang?: string } | null>;
  tracks?: Record<string, unknown[] | number>; // list items, or an error status
  downloads?: Record<string, string | number>; // vtt text, or an error status
  forbiddenReason?: string;
};

function youtube(s: Scenario) {
  const calls: string[] = [];
  const impl = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.includes("/youtube/v3/videos?")) {
      const ids = new URL(url).searchParams.get("id")!.split(",");
      return json({
        items: ids.flatMap((id) => {
          const v = s.videos?.[id] === undefined ? { channelId: UC } : s.videos[id];
          return v ? [{ id, snippet: { channelId: v.channelId ?? UC, defaultAudioLanguage: v.lang } }] : [];
        }),
      });
    }
    if (url.includes("/youtube/v3/captions?")) {
      const id = new URL(url).searchParams.get("videoId")!;
      const t = s.tracks?.[id] ?? [];
      if (typeof t === "number") return json({ error: { errors: [{ reason: s.forbiddenReason ?? "forbidden" }] } }, t);
      return json({ items: t });
    }
    const m = /\/youtube\/v3\/captions\/([^?]+)\?tfmt=vtt/.exec(url);
    if (m) {
      const d = s.downloads?.[decodeURIComponent(m[1])];
      if (typeof d === "number") return json({ error: { errors: [{ reason: s.forbiddenReason ?? "forbidden" }] } }, d);
      return new Response(d ?? "", { status: 200 });
    }
    throw new Error(`unexpected ${url}`);
  });
  return { impl: impl as unknown as typeof fetch, calls, mock: impl };
}

const item = (id: string, over: { etag?: string; kind?: string; lang?: string } = {}) => ({
  id,
  etag: over.etag ?? `etag-${id}`,
  snippet: { language: over.lang ?? "en", trackKind: over.kind ?? "standard", status: "serving", isDraft: false, lastUpdated: "2026-11-01T00:00:00Z" },
});

function memoryStore(maxVideos = 300) {
  const rows = new Map<string, TranscriptDoc>();
  const count = (u: string, except: string) => [...rows.values()].filter((r) => r.userId === u && r.videoId !== except).length;
  const store: TranscriptStore = {
    async get(u, v) {
      return rows.get(`${u}|${v}`) ?? null;
    },
    async hasRoom(u, v) {
      return count(u, v) < maxVideos;
    },
    async put(d) {
      if (count(d.userId, d.videoId) + 1 > maxVideos) throw new TranscriptLimitError();
      rows.set(`${d.userId}|${d.videoId}`, d);
    },
  };
  return { rows, store };
}

function setup(s: Scenario, opts: { budget?: number; owns?: boolean; token?: () => Promise<string>; userUnits?: number; maxVideos?: number } = {}) {
  const yt = youtube(s);
  const mem = memoryStore(opts.maxVideos);
  const quota = createQuotaLedger({ store: memoryQuotaStore(), budget: opts.budget ?? 9000, now: () => NOW });
  // Per-user shares live in the same kind of store as the app-wide ledger; a user budget is only set when a test asks for one.
  const userStore = memoryQuotaStore();
  const userBudget = opts.userUnits === undefined ? undefined : createUserBudget({ store: userStore, unitsPerDay: opts.userUnits, now: () => NOW });
  const account = {
    assertOwns: vi.fn(async (_u: string, c: string) => {
      if (opts.owns === false || c !== UC) throw new YtConnectError("not_owner");
    }),
    accessToken: vi.fn(opts.token ?? (async () => "tok")),
  } as unknown as YoutubeAccount;
  const fetcher = createCaptionFetcher({ account, quota, userBudget, store: mem.store, fetch: yt.impl, now: () => NOW });
  return { ...yt, ...mem, quota, account, fetcher, userStore };
}

describe("createCaptionFetcher", () => {
  it("downloads the best track, parses it, caches it and spends 1 + 50 + 200 units for one video", async () => {
    const t = setup({
      videos: { [V1]: { lang: "en" } },
      tracks: { [V1]: [item("asr", { kind: "ASR" }), item("man")] },
      downloads: { man: VTT("hello there friendly people today") },
    });
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] });
    expect(r.unitsSpent).toBe(251);
    expect(await t.quota.usedToday()).toBe(251);
    expect(r.videos).toEqual([
      { videoId: V1, status: "fetched", kind: "manual", lang: "en", transcript: { text: "hello there friendly people today", words: 5, spokenSeconds: 10 } },
    ]);
    const row = t.rows.get(`u1|${V1}`)!;
    expect(row).toMatchObject({ userId: "u1", videoId: V1, trackId: "man", etag: "etag-man", lang: "en", kind: "manual", text: "hello there friendly people today" });
    expect(row.fetchedAt).toEqual(new Date(NOW));
    // The owner's token is sent in a header only, never in the URL.
    const init = (t.mock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(t.calls.some((u) => u.includes("tok"))).toBe(false);
  });

  it("re-uses the cache when the track id and etag are unchanged: no download units", async () => {
    const t = setup({ tracks: { [V1]: [item("man")] }, downloads: { man: VTT("some spoken words here") } });
    await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] });
    const second = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] });
    expect(second.videos[0]).toMatchObject({ status: "cached", kind: "manual" });
    expect(second.unitsSpent).toBe(51); // videos.list + captions.list, no download
    expect(t.calls.filter((u) => u.includes("tfmt=vtt"))).toHaveLength(1);
  });

  it("downloads again when the etag changed, and keeps one row per video", async () => {
    const s: Scenario = { tracks: { [V1]: [item("man", { etag: "A" })] }, downloads: { man: VTT("first version of words") } };
    const t = setup(s);
    await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] });
    s.tracks![V1] = [item("man", { etag: "B" })];
    s.downloads!.man = VTT("second version of the words");
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] });
    expect(r.videos[0]).toMatchObject({ status: "fetched", transcript: { text: "second version of the words" } });
    expect(t.rows.size).toBe(1);
    expect(t.rows.get(`u1|${V1}`)?.etag).toBe("B");
  });

  it("stops cleanly when the budget runs out and reports the videos it skipped", async () => {
    const t = setup(
      {
        tracks: { [V1]: [item("a")], [V2]: [item("b")], [V3]: [item("c")] },
        downloads: { a: VTT("one two three four"), b: VTT("five six seven eight"), c: VTT("nine ten eleven twelve") },
      },
      { budget: 251 + 51 }, // enough for videos.list + the first video, then the second video's list but not its download
    );
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1, V2, V3] });
    expect(r.videos.map((v) => v.status)).toEqual(["fetched", "skipped", "skipped"]);
    expect(r.quotaStopped).toMatchObject({ retryAt: "2026-12-06T08:00:00.000Z", scope: "app" });
    expect(r.quotaStopped?.message).toMatch(/Try again after/);
    expect(r.unitsSpent).toBe(251 + 50);
    expect(await t.quota.usedToday()).toBe(301);
    expect(t.rows.has(`u1|${V1}`)).toBe(true);
    expect(t.rows.has(`u1|${V2}`)).toBe(false);
  });

  it("makes no YouTube call at all when even the first reservation is refused", async () => {
    const t = setup({}, { budget: 0 });
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1, V2] });
    expect(r.videos.map((v) => v.status)).toEqual(["skipped", "skipped"]);
    expect(r.quotaStopped).toBeDefined();
    expect(r.unitsSpent).toBe(0);
    expect(t.calls).toHaveLength(0);
  });

  it("treats a 403 on one video as that video's problem and carries on with the others", async () => {
    const t = setup({
      tracks: { [V1]: 403, [V2]: [item("b")] },
      downloads: { b: VTT("alpha beta gamma delta") },
    });
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1, V2] });
    expect(r.videos[0]).toMatchObject({ videoId: V1, status: "forbidden" });
    expect(r.videos[1]).toMatchObject({ videoId: V2, status: "fetched" });
  });

  it("treats a 403 on the download (typical for auto-generated tracks) as 'forbidden' and does not cache it", async () => {
    const t = setup({ tracks: { [V1]: [item("asr", { kind: "ASR" })] }, downloads: { asr: 403 } });
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] });
    expect(r.videos[0]).toMatchObject({ status: "forbidden" });
    expect(t.rows.size).toBe(0);
  });

  it("reads Google's own quotaExceeded 403 as a budget stop, not a per-video error", async () => {
    const t = setup({ tracks: { [V1]: 403, [V2]: [item("b")] }, forbiddenReason: "quotaExceeded" });
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1, V2] });
    expect(r.videos.map((v) => v.status)).toEqual(["skipped", "skipped"]);
    expect(r.quotaStopped).toBeDefined();
  });

  it("fails the whole request when the token is missing the YouTube scope or revoked", async () => {
    const scope = setup({ tracks: { [V1]: 403 }, forbiddenReason: "insufficientPermissions" });
    await expect(scope.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] })).rejects.toMatchObject({ code: "scope_missing" });
    const revoked = setup({}, { token: async () => { throw new YtConnectError("token_revoked"); } });
    await expect(revoked.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] })).rejects.toMatchObject({ code: "token_revoked" });
    expect(revoked.calls).toHaveLength(0);
  });

  it("only works for a channel the user owns, before any YouTube call", async () => {
    const t = setup({}, { owns: false });
    await expect(t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] })).rejects.toMatchObject({ code: "not_owner", status: 403 });
    expect(t.calls).toHaveLength(0);
    expect(await t.quota.usedToday()).toBe(0);
  });

  it("refuses videos that aren't on the connected channel, without spending caption units on them", async () => {
    const t = setup({ videos: { [V1]: { channelId: "UCsomeoneelsesomeoneels" }, [V2]: null } });
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1, V2] });
    expect(r.videos.map((v) => v.status)).toEqual(["not_on_channel", "not_found"]);
    expect(r.unitsSpent).toBe(1);
    expect(t.calls.some((u) => u.includes("/captions"))).toBe(false);
  });

  it("reports videos with no usable track, empty tracks and invalid ids", async () => {
    const t = setup({
      tracks: { [V1]: [], [V2]: [item("e")] },
      downloads: { e: "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n[Music]\n" },
    });
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1, V2, "bad"] });
    expect(r.videos.map((v) => v.status)).toEqual(["no_captions", "empty", "invalid"]);
    expect(t.rows.size).toBe(0);
  });

  it("de-duplicates ids, keeps the requested order, and refuses more than 10 videos", async () => {
    const t = setup({ tracks: { [V1]: [item("a")], [V2]: [item("b")] }, downloads: { a: VTT("one two three"), b: VTT("four five six") } });
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V2, V1, V2] });
    expect(r.videos.map((v) => v.videoId)).toEqual([V2, V1]);
    const many = Array.from({ length: 11 }, (_, i) => `bbbbbbbbb${String(i).padStart(2, "0")}`);
    await expect(t.fetcher.fetch("u1", { channelId: UC, videoIds: many })).rejects.toThrow(RangeError);
  });

  it("cachedOnly never calls YouTube and spends nothing", async () => {
    const t = setup({ tracks: { [V1]: [item("a")] }, downloads: { a: VTT("one two three four") } });
    await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] });
    t.mock.mockClear();
    const before = await t.quota.usedToday();
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1, V2], cachedOnly: true });
    expect(r.videos.map((v) => v.status)).toEqual(["cached", "not_cached"]);
    expect(r.unitsSpent).toBe(0);
    expect(t.mock).not.toHaveBeenCalled();
    expect(await t.quota.usedToday()).toBe(before);
  });

  it("keeps every user's transcripts separate", async () => {
    const t = setup({ tracks: { [V1]: [item("a")] }, downloads: { a: VTT("one two three four") } });
    await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] });
    const other = await t.fetcher.fetch("u2", { channelId: UC, videoIds: [V1], cachedOnly: true });
    expect(other.videos[0]).toMatchObject({ status: "not_cached" });
    expect(t.rows.has(`u2|${V1}`)).toBe(false);
  });

  it("caps very long transcripts and rejects oversized downloads", async () => {
    const long = VTT("word ".repeat(MAX_TRANSCRIPT_CHARS / 4));
    const huge = "x".repeat(2 * 1024 * 1024 + 1);
    const t = setup({ tracks: { [V1]: [item("a")], [V2]: [item("b")] }, downloads: { a: long, b: huge } });
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1, V2] });
    expect(r.videos[0]).toMatchObject({ status: "fetched" });
    expect(t.rows.get(`u1|${V1}`)!.text.length).toBeLessThanOrEqual(MAX_TRANSCRIPT_CHARS);
    expect(r.videos[1]).toMatchObject({ status: "too_large" });
  });

  it("fetched transcripts feed the caption metrics exactly like uploaded files", async () => {
    const text = "we talk about the very same thing in every single video of this channel";
    const t = setup({
      tracks: { [V1]: [item("a")], [V2]: [item("b")] },
      downloads: { a: VTT(text), b: VTT(text) },
    });
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1, V2] });
    const items = r.videos.flatMap((v) => ("transcript" in v ? [{ videoId: v.videoId, captions: v.transcript }] : []));
    const metrics = deriveCaptionMetrics(items, [{ videoId: V1, durationSec: 60 }, { videoId: V2, durationSec: 60 }]);
    expect(metrics).toHaveLength(2);
    expect(metrics[0].wordsPerMinute).toBe(14);
    expect(metrics[0].transcriptNeighbour).toBeGreaterThan(0.9);
    expect(metrics[0].transcriptNeighbourId).toBe(V2);
  });
});

describe("per-user limits", () => {
  const two = (): Scenario => ({
    tracks: { [V1]: [item("a")], [V2]: [item("b")], [V3]: [item("c")] },
    downloads: { a: VTT("one two three four"), b: VTT("five six seven eight"), c: VTT("nine ten eleven twelve") },
  });

  it("stops one user at their own daily share, keeps what was fetched, and says whose limit it was", async () => {
    // 1 (videos.list) + 251 for the first video fits in 300; the second video's captions.list (50) does not.
    const t = setup(two(), { userUnits: 300 });
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1, V2, V3] });
    expect(r.videos.map((v) => v.status)).toEqual(["fetched", "skipped", "skipped"]);
    expect(r.quotaStopped).toMatchObject({ scope: "user" });
    expect(r.quotaStopped?.message).toMatch(/your share of today's YouTube budget/);
    expect(r.unitsSpent).toBe(251);
    expect(t.rows.has(`u1|${V1}`)).toBe(true);
    expect(await t.quota.usedToday()).toBe(251); // nothing reserved beyond what was spent
  });

  it("throws (a 429 upstream) when the user's share is already used up and nothing could be done, with no YouTube call", async () => {
    const t = setup(two(), { userUnits: 251 });
    await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] }); // spends exactly 251
    t.mock.mockClear();
    await expect(t.fetcher.fetch("u1", { channelId: UC, videoIds: [V2] })).rejects.toBeInstanceOf(UserBudgetError);
    expect(t.mock).not.toHaveBeenCalled();
  });

  it("one user's use never affects another user's share", async () => {
    const t = setup(two(), { userUnits: 251 });
    await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] });
    await expect(t.fetcher.fetch("u1", { channelId: UC, videoIds: [V2] })).rejects.toBeInstanceOf(UserBudgetError);
    const other = await t.fetcher.fetch("u2", { channelId: UC, videoIds: [V2] });
    expect(other.videos[0]).toMatchObject({ status: "fetched" });
    expect(other.quotaStopped).toBeUndefined();
  });

  it("the user's share resets with the Pacific day", async () => {
    const store = memoryQuotaStore();
    let now = NOW;
    const b = createUserBudget({ store, unitsPerDay: 100, now: () => now });
    await b.reserve("u1", 100);
    await expect(b.reserve("u1", 1)).rejects.toBeInstanceOf(UserBudgetError);
    now = NOW + 24 * 3_600_000;
    await expect(b.reserve("u1", 100)).resolves.toBeUndefined();
    expect([...store.days.keys()].every((k) => k.startsWith("user:u1:"))).toBe(true);
  });

  it("refuses to download when the user's transcript cache is full, without spending the 200 units", async () => {
    const t = setup(two(), { maxVideos: 1 });
    const first = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] });
    expect(first.videos[0]).toMatchObject({ status: "fetched" });
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V2, V3] });
    expect(r.videos.map((v) => v.status)).toEqual(["cache_full", "cache_full"]);
    expect(r.videos[0]).toMatchObject({ message: expect.stringMatching(/transcript cache is full/) });
    expect(r.unitsSpent).toBe(1 + 50 + 50); // videos.list and two captions.list calls, no downloads
    expect(t.calls.filter((u) => u.includes("tfmt=vtt"))).toHaveLength(1);
    expect(t.rows.size).toBe(1);
  });

  it("a full cache still refreshes a video that is already cached", async () => {
    const s = two();
    const t = setup(s, { maxVideos: 1 });
    await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] });
    s.tracks![V1] = [item("a", { etag: "changed" })];
    const r = await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] });
    expect(r.videos[0]).toMatchObject({ status: "fetched" });
    expect(t.rows.size).toBe(1);
  });

  it("another user's cache is not counted against this one", async () => {
    const t = setup(two(), { maxVideos: 1 });
    await t.fetcher.fetch("u1", { channelId: UC, videoIds: [V1] });
    const other = await t.fetcher.fetch("u2", { channelId: UC, videoIds: [V2] });
    expect(other.videos[0]).toMatchObject({ status: "fetched" });
  });
});
