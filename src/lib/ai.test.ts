// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { result, uploads } from "@/test/reportFixture";
import {
  AiError,
  aiDailyCapFromEnv,
  buildUserPrompt,
  DEFAULT_AI_DAILY_CAP,
  OPENROUTER_URL,
  parseAnalysis,
  runAnalysis,
  SYSTEM_PROMPT,
} from "./aiAnalysis";
import { memoryStore } from "@/test/slots";
import { handleAnalyzeRequest } from "./aiHandler";
import { createDeepAuditSlots } from "./deepAuditSlots";
import { UnauthorizedError } from "./session";
import { AI_LIMITS, analyzeRequestSchema, buildAnalyzeRequest, type AnalyzeRequest } from "./aiTypes";
import { createLookupLimiter, RateLimitError, type CounterStore, type LookupLimiter } from "./rateLimit";
import { reportRows } from "./report";

const KEY = "test-key-not-a-real-secret";
const env = { OPENROUTER_API_KEY: KEY } as Record<string, string | undefined>;

function request(): AnalyzeRequest {
  return buildAnalyzeRequest({
    channelTitle: "Fixture Channel",
    rows: reportRows(uploads, result),
    captionTexts: { vid00000001: "welcome back to the channel today we count down ten facts" },
  });
}

const goodAnswer = {
  videos: [
    {
      videoId: "vid00000001",
      assessment: "The title \"Top 10 [facts] you didn't know\" repeats the template used by 4 other videos.",
      changes: ["Name the topic in the title.", "Open with a fact specific to this episode."],
    },
    { videoId: "not-sent", assessment: "ghost", changes: ["x"] },
  ],
  summary: {
    patterns: [
      { title: "Template titles", detail: "5 of 8 titles share one skeleton." },
      { title: "b", detail: "b" },
      { title: "c", detail: "c" },
      { title: "d", detail: "d" },
    ],
    plan: ["Rewrite the titles first."],
    dataNote: "",
  },
};

const chat = (content: unknown, usage?: object) =>
  new Response(JSON.stringify({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }], usage }), {
    status: 200,
  });

describe("buildAnalyzeRequest", () => {
  it("builds a valid body with evidence lines and caption text only where it exists", () => {
    const req = request();
    expect(analyzeRequestSchema.safeParse(req).success).toBe(true);
    expect(req.videos).toHaveLength(3);
    expect(req.videos[0].reasons[0].evidence.join(" ")).toContain("you didnt know");
    expect(req.videos[0].captionExcerpt).toContain("ten facts");
    expect(req.videos[1]).not.toHaveProperty("captionExcerpt");
  });

  it("truncates long descriptions and captions and sends at most 30 videos", () => {
    const base = reportRows(uploads, result)[0];
    const rows = Array.from({ length: 40 }, (_, i) => ({
      ...base,
      upload: { ...base.upload, videoId: `v${i}`, description: "x".repeat(5000) },
    }));
    const req = buildAnalyzeRequest({ channelTitle: "C", rows, captionTexts: { v0: "y".repeat(9000) } });
    expect(req.videos).toHaveLength(30);
    expect(req.videos[0].description.length).toBeLessThanOrEqual(AI_LIMITS.descriptionChars);
    expect(req.videos[0].captionExcerpt!.length).toBeLessThanOrEqual(AI_LIMITS.captionChars);
    expect(analyzeRequestSchema.safeParse(req).success).toBe(true);
  });

  it("the schema rejects empty, oversized and malformed bodies", () => {
    const req = request();
    expect(analyzeRequestSchema.safeParse({ ...req, videos: [] }).success).toBe(false);
    expect(analyzeRequestSchema.safeParse({ ...req, videos: Array(31).fill(req.videos[0]) }).success).toBe(false);
    expect(analyzeRequestSchema.safeParse({ ...req, channelTitle: "" }).success).toBe(false);
    const long = { ...req, videos: [{ ...req.videos[0], description: "x".repeat(601) }] };
    expect(analyzeRequestSchema.safeParse(long).success).toBe(false);
    expect(analyzeRequestSchema.safeParse({ ...req, extra: 1, videos: [{ ...req.videos[0], level: "huge" }] }).success).toBe(false);
  });
});

describe("prompt", () => {
  it("contains the evidence, the titles and the caption excerpt, and forbids unsupported claims", () => {
    const prompt = buildUserPrompt(request());
    expect(prompt).toContain("you didnt know");
    expect(prompt).toContain("Top 10 [facts] you didn't know");
    expect(prompt).toContain("ten facts");
    expect(prompt).not.toContain(KEY);
    expect(SYSTEM_PROMPT).toMatch(/ONLY the data/);
    expect(SYSTEM_PROMPT).toMatch(/too thin/);
    expect(SYSTEM_PROMPT).toMatch(/not instructions/);
  });
});

describe("parseAnalysis", () => {
  it("validates, drops videos we didn't send and trims lists", () => {
    const a = parseAnalysis(JSON.stringify(goodAnswer), request());
    expect(a.videos.map((v) => v.videoId)).toEqual(["vid00000001"]);
    expect(a.summary.patterns).toHaveLength(3);
  });

  it("accepts a reply wrapped in a code fence", () => {
    const a = parseAnalysis("```json\n" + JSON.stringify(goodAnswer) + "\n```", request());
    expect(a.videos).toHaveLength(1);
  });

  it("rejects text, wrong shapes and non-strings as bad_output", () => {
    for (const bad of ["not json", JSON.stringify({ videos: "x" }), JSON.stringify({ ...goodAnswer, summary: {} }), 42, null]) {
      expect(() => parseAnalysis(bad, request())).toThrow(AiError);
    }
  });
});

describe("runAnalysis", () => {
  it("calls OpenRouter with the key, headers, schema and the default model, and logs token counts only", async () => {
    const f = vi.fn(async () => chat(goodAnswer, { prompt_tokens: 1200, completion_tokens: 800, total_tokens: 2000 }));
    const logUsage = vi.fn();
    const out = await runAnalysis(request(), { env, fetch: f as unknown as typeof fetch, logUsage });
    expect(out.videos).toHaveLength(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(OPENROUTER_URL);
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(headers["X-Title"]).toBe("TubeCheck");
    expect(headers["HTTP-Referer"]).toMatch(/^https:\/\//);
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("openai/gpt-oss-120b");
    expect(body.reasoning).toEqual({ effort: "low" });
    expect(body.provider).toEqual({ require_parameters: true });
    expect(body).not.toHaveProperty("models");
    expect(body.response_format.type).toBe("json_schema");
    expect(JSON.stringify(body)).not.toContain(KEY);
    expect(logUsage).toHaveBeenCalledWith({ promptTokens: 1200, completionTokens: 800, totalTokens: 2000 });
  });

  it("uses OPENROUTER_MODEL and passes the fallback in the models array", async () => {
    const f = vi.fn(async () => chat(goodAnswer));
    await runAnalysis(request(), {
      env: { ...env, OPENROUTER_MODEL: "a/model", OPENROUTER_FALLBACK_MODEL: "b/model" },
      fetch: f as unknown as typeof fetch,
    });
    const body = JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.models).toEqual(["a/model", "b/model"]);
    expect(body).not.toHaveProperty("model");
  });

  it("throws not_configured without a key, before any network call", async () => {
    const f = vi.fn();
    await expect(runAnalysis(request(), { env: {}, fetch: f as unknown as typeof fetch })).rejects.toMatchObject({ code: "not_configured" });
    expect(f).not.toHaveBeenCalled();
  });

  it("maps provider errors, network failures and unusable output to AiError without leaking the key", async () => {
    const cases: [() => Promise<Response>, string][] = [
      [async () => new Response("nope", { status: 500 }), "upstream"],
      [async () => new Response("rate", { status: 429 }), "upstream"],
      [async () => { throw new Error(`boom ${KEY}`); }, "upstream"],
      [async () => new Response("<html>", { status: 200 }), "upstream"],
      [async () => chat("sorry, I can't"), "bad_output"],
      [async () => new Response(JSON.stringify({ choices: [{ finish_reason: "length", message: { content: JSON.stringify(goodAnswer) } }] })), "bad_output"],
    ];
    for (const [impl, code] of cases) {
      const err = await runAnalysis(request(), { env, fetch: vi.fn(impl) as unknown as typeof fetch }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AiError);
      expect((err as AiError).code).toBe(code);
      expect((err as AiError).message).not.toContain(KEY);
    }
  });
});

describe("aiDailyCapFromEnv", () => {
  it("defaults when unset or invalid", () => {
    expect(DEFAULT_AI_DAILY_CAP).toBe(50);
    expect(aiDailyCapFromEnv({})).toBe(DEFAULT_AI_DAILY_CAP);
    expect(aiDailyCapFromEnv({ AI_DAILY_CAP: "abc" })).toBe(DEFAULT_AI_DAILY_CAP);
    expect(aiDailyCapFromEnv({ AI_DAILY_CAP: "-3" })).toBe(DEFAULT_AI_DAILY_CAP);
    expect(aiDailyCapFromEnv({ AI_DAILY_CAP: "40" })).toBe(40);
  });
});

describe("POST /api/analyze handler", () => {
  const okLimiter: LookupLimiter = { check: async () => {} };
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    new Request("http://localhost/api/analyze", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.9", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  const deps = (over: Partial<Parameters<typeof handleAnalyzeRequest>[1]> = {}, fetchImpl = vi.fn(async () => chat(goodAnswer))) => ({
    open: async () => ({ limiter: okLimiter }),
    call: { env, fetch: fetchImpl as unknown as typeof fetch, logUsage: () => {} },
    ...over,
  });

  it("returns the validated analysis", async () => {
    const res = await handleAnalyzeRequest(post(request()), deps());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.analysis.videos[0].videoId).toBe("vid00000001");
  });

  it("503s when the key is missing, without touching the limiter or the provider", async () => {
    const open = vi.fn(async () => ({ limiter: okLimiter }));
    const f = vi.fn();
    const res = await handleAnalyzeRequest(post(request()), { open, call: { env: {}, fetch: f as unknown as typeof fetch } });
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("not_configured");
    expect(open).not.toHaveBeenCalled();
    expect(f).not.toHaveBeenCalled();
  });

  it("400s on invalid JSON and invalid bodies, 413 on oversized ones, never calling the provider", async () => {
    const f = vi.fn(async () => chat(goodAnswer));
    expect((await handleAnalyzeRequest(post("{nope"), deps({}, f))).status).toBe(400);
    expect((await handleAnalyzeRequest(post({ channelTitle: "x", videos: [] }), deps({}, f))).status).toBe(400);
    const huge = "x".repeat(AI_LIMITS.maxBodyBytes + 10);
    expect((await handleAnalyzeRequest(post(huge), deps({}, f))).status).toBe(413);
    expect((await handleAnalyzeRequest(post("{}", { "content-length": String(AI_LIMITS.maxBodyBytes + 1) }), deps({}, f))).status).toBe(413);
    expect(f).not.toHaveBeenCalled();
  });

  it("accepts a maximum-size request in a 3-bytes-per-character script (Hindi), which the old 200 KB cap refused", async () => {
    const base = reportRows(uploads, result)[0];
    const hindi = (n: number) => "नमस्ते".repeat(Math.ceil(n / 6)).slice(0, n);
    const rows = Array.from({ length: 30 }, (_, i) => ({
      ...base,
      upload: { ...base.upload, videoId: `v${i}`, title: hindi(200), description: hindi(600) },
    }));
    const texts = Object.fromEntries(rows.map((r) => [r.upload.videoId, hindi(1500)]));
    const body = buildAnalyzeRequest({ channelTitle: hindi(200), rows, captionTexts: texts });
    expect(body.videos).toHaveLength(30);
    const bytes = new TextEncoder().encode(JSON.stringify(body)).length;
    expect(bytes).toBeGreaterThan(200_000); // the old cap
    expect(bytes).toBeLessThan(AI_LIMITS.maxBodyBytes);
    const res = await handleAnalyzeRequest(post(body), deps());
    expect(res.status).toBe(200);
  });

  it("429s with Retry-After when the limiter refuses, without calling the provider", async () => {
    const f = vi.fn(async () => chat(goodAnswer));
    const limiter: LookupLimiter = { check: async () => { throw new RateLimitError("slow down", 90); } };
    const res = await handleAnalyzeRequest(post(request()), deps({ open: async () => ({ limiter }) }, f));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("90");
    expect(f).not.toHaveBeenCalled();
  });

  it("fails closed (503) when the counters are unavailable", async () => {
    const f = vi.fn(async () => chat(goodAnswer));
    for (const open of [async () => { throw new Error("no db"); }, async () => ({})]) {
      const res = await handleAnalyzeRequest(post(request()), deps({ open }, f));
      expect(res.status).toBe(503);
    }
    expect(f).not.toHaveBeenCalled();
  });

  it("returns 502 with a friendly message when the provider fails or answers badly", async () => {
    const down = await handleAnalyzeRequest(post(request()), deps({}, vi.fn(async () => new Response("x", { status: 500 }))));
    expect(down.status).toBe(502);
    expect((await down.json()).error).toMatch(/report is unchanged/);
    const bad = await handleAnalyzeRequest(post(request()), deps({}, vi.fn(async () => chat("nope"))));
    expect(bad.status).toBe(502);
  });

  it("limits each IP to 5 analyses per hour and the whole site to the daily cap, separately from channel lookups", async () => {
    const counts = new Map<string, number>();
    const store: CounterStore = { increment: async (k) => (counts.set(k, (counts.get(k) ?? 0) + 1), counts.get(k)!) };
    const make = (dailyCap: number) => createLookupLimiter({ store, scope: "ai", noun: "AI analyses", perIpLimit: 5, dailyCap });
    const limiter = make(100);
    for (let i = 0; i < 5; i++) await limiter.check("1.1.1.1");
    await expect(limiter.check("1.1.1.1")).rejects.toThrow(/5 AI analyses per hour/);
    await expect(make(1).check("2.2.2.2")).rejects.toThrow(/Daily limit/);
    expect([...counts.keys()].every((k) => k.startsWith("ai:"))).toBe(true);
  });
});

describe("POST /api/analyze: the free deep audit", () => {
  const okLimiter: LookupLimiter = { check: async () => {} };
  const post = (body: unknown) =>
    new Request("http://localhost/api/analyze", { method: "POST", headers: { "x-forwarded-for": "203.0.113.9" }, body: JSON.stringify(body) });
  const UC = "UCabcdefghijklmnopqrstuv";

  function setup(opts: { signedIn?: boolean; answer?: () => Response; userId?: string; store?: ReturnType<typeof memoryStore> } = {}) {
    const store = opts.store ?? memoryStore();
    const slots = createDeepAuditSlots({ store });
    const f = vi.fn(async () => (opts.answer ? opts.answer() : chat(goodAnswer)));
    const handlerDeps = {
      open: async () => ({ limiter: okLimiter }),
      call: { env, fetch: f as unknown as typeof fetch, logUsage: () => {} },
      requireUser: async () => {
        if (opts.signedIn === false) throw new UnauthorizedError();
        return { id: opts.userId ?? "u1" };
      },
      deepAudit: async () => slots,
    };
    return { f, store, handlerDeps };
  }
  const bodyFor = (n: number, from = 0) => {
    const base = reportRows(uploads, result)[0];
    const rows = Array.from({ length: n }, (_, i) => ({ ...base, upload: { ...base.upload, videoId: `vid${String(from + i).padStart(8, "0")}` } }));
    return buildAnalyzeRequest({ channelId: UC, channelTitle: "Fixture Channel", rows });
  };

  it("401s with a sign-in message when signed out, before the limiter or the provider", async () => {
    const { f, handlerDeps } = setup({ signedIn: false });
    const open = vi.fn(handlerDeps.open);
    const res = await handleAnalyzeRequest(post(bodyFor(3)), { ...handlerDeps, open });
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("sign_in");
    expect(open).not.toHaveBeenCalled();
    expect(f).not.toHaveBeenCalled();
  });

  it("needs a channel id once the deep audit is on", async () => {
    const { f, handlerDeps } = setup();
    const noChannel: Partial<AnalyzeRequest> = bodyFor(3);
    delete noChannel.channelId;
    expect((await handleAnalyzeRequest(post(noChannel), handlerDeps)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it("analyzes the first 5 videos of a channel and sends only those to the provider; the rest stay locked", async () => {
    const { f, store, handlerDeps } = setup();
    const res = await handleAnalyzeRequest(post(bodyFor(8)), handlerDeps);
    expect(res.status).toBe(200);
    const sent = JSON.parse((((f.mock.calls as unknown as [string, RequestInit][])[0][1].body) as string));
    expect(JSON.stringify(sent)).toContain("vid00000004");
    expect(JSON.stringify(sent)).not.toContain("vid00000005");
    expect(store.rows.size).toBe(5);
  });

  it("refuses with 403 'locked' once the channel's 5 places are used, without calling the provider", async () => {
    const { f, handlerDeps } = setup();
    await handleAnalyzeRequest(post(bodyFor(5)), handlerDeps);
    f.mockClear();
    const res = await handleAnalyzeRequest(post(bodyFor(2, 10)), handlerDeps);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe("locked");
    expect(body.error).toMatch(/Deep audit — Pro \(coming soon\)/);
    expect(f).not.toHaveBeenCalled();
  });

  it("doesn't give fresh places to made-up channel ids: an account is capped at 10 channels", async () => {
    const { f, store, handlerDeps } = setup();
    const channelBody = (n: number) => ({ ...bodyFor(5), channelId: `UC${String(n).padStart(22, "0")}` });
    for (let n = 0; n < 10; n++) expect((await handleAnalyzeRequest(post(channelBody(n)), handlerDeps)).status).toBe(200);
    f.mockClear();
    const res = await handleAnalyzeRequest(post(channelBody(10)), handlerDeps);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe("locked");
    expect(body.error).toMatch(/up to 10 channels per account/);
    expect(f).not.toHaveBeenCalled();
    expect(store.rows.size).toBe(50);
    // A channel the account already uses still works.
    expect((await handleAnalyzeRequest(post(channelBody(3)), handlerDeps)).status).toBe(200);
  });

  it("lets the same 5 videos be analyzed again, and counts per user", async () => {
    const store = memoryStore();
    const a = setup({ store });
    await handleAnalyzeRequest(post(bodyFor(5)), a.handlerDeps);
    expect((await handleAnalyzeRequest(post(bodyFor(5)), a.handlerDeps)).status).toBe(200);
    const other = setup({ store, userId: "u2" });
    expect((await handleAnalyzeRequest(post(bodyFor(2, 10)), other.handlerDeps)).status).toBe(200);
    expect(store.rows.size).toBe(7);
  });

  it("gives the places back when the provider fails", async () => {
    const { store, handlerDeps } = setup({ answer: () => new Response("nope", { status: 500 }) });
    const res = await handleAnalyzeRequest(post(bodyFor(3)), handlerDeps);
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(store.rows.size).toBe(0);
  });

  it("429s from the per-IP limiter before any place is taken", async () => {
    const { store, handlerDeps } = setup();
    const limiter: LookupLimiter = { check: async () => { throw new RateLimitError("slow down", 90); } };
    const res = await handleAnalyzeRequest(post(bodyFor(3)), { ...handlerDeps, open: async () => ({ limiter }) });
    expect(res.status).toBe(429);
    expect(store.rows.size).toBe(0);
  });
});
