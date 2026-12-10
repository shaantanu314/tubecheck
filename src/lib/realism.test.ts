// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { OPENROUTER_URL } from "./aiAnalysis";
import { createDailyLimiter, createLookupLimiter, RateLimitError, type CounterStore } from "./rateLimit";
import { handleRealismRequest, type RealismHandlerDeps } from "./realismHandler";
import { DEFAULT_VISION_MODEL, parseRealism, REALISM_SYSTEM_PROMPT, runRealism, visionModelFromEnv } from "./realismProvider";
import {
  REALISM_LIMITS,
  base64DecodedBytes,
  checkImages,
  imageSize,
  realismRequestSchema,
} from "./realismTypes";

const KEY = "test-key-not-a-real-secret";
const env = { OPENROUTER_API_KEY: KEY } as Record<string, string | undefined>;

/** A minimal JPEG header (SOF0) of the given size, padded to `bytes` long. Enough for the header reader. */
function jpeg(width: number, height: number, bytes = 40): Uint8Array {
  const b = new Uint8Array(Math.max(bytes, 24));
  b.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03]);
  return b;
}

/** A minimal lossy-extended WebP (VP8X) header of the given size. */
function webp(width: number, height: number): Uint8Array {
  const b = new Uint8Array(34);
  b.set([...Buffer.from("RIFF"), 26, 0, 0, 0, ...Buffer.from("WEBP"), ...Buffer.from("VP8X"), 10, 0, 0, 0, 0, 0, 0, 0]);
  const w = width - 1;
  const h = height - 1;
  b.set([w & 255, (w >> 8) & 255, (w >> 16) & 255, h & 255, (h >> 8) & 255, (h >> 16) & 255], 24);
  return b;
}

const url = (bytes: Uint8Array, mime = "image/jpeg") => `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
const okImage = () => url(jpeg(768, 432));

const goodAnswer = {
  realism: "photorealistic",
  mistakableForReal: true,
  hasRealisticPerson: true,
  reason: "A man in a grey jacket stands on a street with natural light and shadows.",
  confidence: "medium",
};

const chat = (content: unknown, usage?: object) =>
  new Response(JSON.stringify({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }], usage }), {
    status: 200,
  });

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/realism", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.9", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function memoryStore(): CounterStore & { counts: Map<string, number> } {
  const counts = new Map<string, number>();
  return {
    counts,
    async increment(key) {
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return n;
    },
  };
}

function deps(over: Partial<RealismHandlerDeps> & { store?: ReturnType<typeof memoryStore> } = {}): RealismHandlerDeps {
  const store = over.store ?? memoryStore();
  return {
    open: over.open ?? (async () => ({
      ipLimiter: createLookupLimiter({ store, scope: "realism", perIpLimit: 2, dailyCap: Number.MAX_SAFE_INTEGER }),
      dailyLimiter: createDailyLimiter({ store, scope: "ai", cap: 100 }),
    })),
    call: over.call ?? { env },
  };
}

describe("image checks", () => {
  it("reads sizes from JPEG and WebP headers", () => {
    expect(imageSize(jpeg(640, 360), "image/jpeg")).toEqual({ width: 640, height: 360 });
    expect(imageSize(webp(768, 512), "image/webp")).toEqual({ width: 768, height: 512 });
    expect(imageSize(new Uint8Array(40), "image/jpeg")).toBeNull();
    expect(imageSize(jpeg(10, 10), "image/webp")).toBeNull();
  });

  it("accepts a small picture and rejects too-large, wrong-type and oversized-edge ones", () => {
    expect(checkImages([okImage()])).toBeNull();
    expect(checkImages([url(jpeg(769, 100))])).toMatch(/768 px/);
    expect(checkImages([url(jpeg(100, 900))])).toMatch(/768 px/);
    expect(checkImages([url(jpeg(100, 100, REALISM_LIMITS.maxImageBytes + 10))])).toMatch(/300 KB/);
    expect(checkImages([url(webp(700, 700), "image/jpeg")])).toMatch(/valid/); // claims JPEG, is WebP
    expect(base64DecodedBytes("QUJD")).toBe(3);
    expect(base64DecodedBytes("QUI=")).toBe(2);
  });

  it("schema: 1 to 3 JPEG/WebP data URLs and a known kind", () => {
    expect(realismRequestSchema.safeParse({ images: [okImage()], kind: "thumbnail" }).success).toBe(true);
    expect(realismRequestSchema.safeParse({ images: [] }).success).toBe(false);
    expect(realismRequestSchema.safeParse({ images: [okImage(), okImage(), okImage(), okImage()] }).success).toBe(false);
    expect(realismRequestSchema.safeParse({ images: ["data:image/png;base64,AAAA"] }).success).toBe(false);
    expect(realismRequestSchema.safeParse({ images: ["https://example.com/a.jpg"] }).success).toBe(false);
    expect(realismRequestSchema.safeParse({ images: [okImage()], kind: "audio" }).success).toBe(false);
  });
});

describe("parseRealism", () => {
  it("accepts JSON in a code fence and cuts a long reason to 240 characters", () => {
    const long = { ...goodAnswer, reason: "x".repeat(400) };
    const out = parseRealism("```json\n" + JSON.stringify(long) + "\n```");
    expect(out?.reason.length).toBe(REALISM_LIMITS.reasonChars);
    expect(out?.realism).toBe("photorealistic");
  });
  it("rejects bad shapes", () => {
    expect(parseRealism("not json")).toBeNull();
    expect(parseRealism(JSON.stringify({ ...goodAnswer, realism: "maybe" }))).toBeNull();
    expect(parseRealism(JSON.stringify({ ...goodAnswer, confidence: undefined }))).toBeNull();
    expect(parseRealism(42)).toBeNull();
  });
});

describe("runRealism", () => {
  it("sends the pictures with low detail, the schema and the default model; logs token counts only", async () => {
    const fetchMock = vi.fn(async () => chat(goodAnswer, { prompt_tokens: 1500, completion_tokens: 60, total_tokens: 1560 }));
    const logUsage = vi.fn();
    const out = await runRealism({ images: [okImage()], kind: "video-frame" }, { env, fetch: fetchMock as never, logUsage });
    expect(out).toMatchObject({ ...goodAnswer, unclear: false });
    const [calledUrl, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe(OPENROUTER_URL);
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe(DEFAULT_VISION_MODEL);
    expect(body.response_format.type).toBe("json_schema");
    expect(body.messages[1].content[1]).toEqual({ type: "image_url", image_url: { url: okImage(), detail: "low" } });
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    expect(logUsage).toHaveBeenCalledWith({ promptTokens: 1500, completionTokens: 60, totalTokens: 1560 });
  });

  it("uses OPENROUTER_VISION_MODEL and passes the fallback model", async () => {
    const fetchMock = vi.fn(async () => chat(goodAnswer));
    const e = { ...env, OPENROUTER_VISION_MODEL: "vendor/vision-x", OPENROUTER_FALLBACK_MODEL: "vendor/backup" };
    await runRealism({ images: [okImage()] }, { env: e, fetch: fetchMock as never });
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.models).toEqual(["vendor/vision-x", "vendor/backup"]);
    expect(visionModelFromEnv({})).toBe(DEFAULT_VISION_MODEL);
  });

  it("falls back to plain JSON parsing when the provider rejects json_schema with images", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("no provider supports json_schema", { status: 400 }))
      .mockResolvedValueOnce(chat(goodAnswer));
    const out = await runRealism({ images: [okImage()] }, { env, fetch: fetchMock as never });
    expect(out.unclear).toBe(false);
    const second = JSON.parse((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body as string);
    expect(second.response_format).toBeUndefined();
  });

  it("retries once on invalid JSON, then returns unclear", async () => {
    const fetchMock = vi.fn(async () => chat("sorry, I can't tell"));
    const out = await runRealism({ images: [okImage()] }, { env, fetch: fetchMock as never });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(out).toMatchObject({ unclear: true, realism: "borderline", confidence: "low" });
  });

  it("recovers when the retry is valid", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(chat("{}")).mockResolvedValueOnce(chat(goodAnswer));
    const out = await runRealism({ images: [okImage()] }, { env, fetch: fetchMock as never });
    expect(out.unclear).toBe(false);
  });

  it("the prompt forbids naming the AI tool", () => {
    expect(REALISM_SYSTEM_PROMPT).toMatch(/Never guess which AI tool/);
    expect(REALISM_SYSTEM_PROMPT).toMatch(/borderline/);
  });
});

describe("handleRealismRequest", () => {
  it("returns the answer for a valid request", async () => {
    const fetchMock = vi.fn(async () => chat(goodAnswer));
    const res = await handleRealismRequest(post({ images: [okImage()], kind: "image" }), deps({ call: { env, fetch: fetchMock as never } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ realism: "photorealistic", unclear: false });
  });

  it("503 not_configured with no counters touched when the key is missing", async () => {
    const store = memoryStore();
    const open = vi.fn();
    const res = await handleRealismRequest(post({ images: [okImage()] }), deps({ store, open, call: { env: {} } }));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("not_configured");
    expect(open).not.toHaveBeenCalled();
    expect(store.counts.size).toBe(0);
  });

  it("400 for too many images, bad MIME, oversized pictures and bad JSON; counters untouched", async () => {
    const store = memoryStore();
    const d = deps({ store });
    for (const body of [
      { images: [okImage(), okImage(), okImage(), okImage()] },
      { images: ["data:image/png;base64,AAAA"] },
      { images: [url(jpeg(100, 100, REALISM_LIMITS.maxImageBytes + 10))] },
      { images: [url(jpeg(1200, 800))] },
      { images: [] },
      "{not json",
    ]) {
      const res = await handleRealismRequest(post(body), d);
      expect(res.status).toBe(400);
    }
    expect(store.counts.size).toBe(0);
  });

  it("lets three pictures of exactly the 300 KB limit through to the provider", async () => {
    const big = url(jpeg(768, 432, REALISM_LIMITS.maxImageBytes));
    expect(base64DecodedBytes(big.split(",")[1])).toBe(REALISM_LIMITS.maxImageBytes);
    const body = { images: [big, big, big], kind: "video-frame" };
    expect(JSON.stringify(body).length).toBeLessThanOrEqual(REALISM_LIMITS.maxBodyBytes);
    expect(JSON.stringify(body).length).toBeGreaterThan(1_000_000); // the case the old 1 MB limit refused
    const fetchMock = vi.fn(async () => chat(goodAnswer));
    const res = await handleRealismRequest(post(body), deps({ call: { env, fetch: fetchMock as never } }));
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("413 when the body is over the limit", async () => {
    const res = await handleRealismRequest(post("x".repeat(REALISM_LIMITS.maxBodyBytes + 1)), deps());
    expect(res.status).toBe(413);
    const declared = await handleRealismRequest(post({ images: [okImage()] }, { "content-length": String(REALISM_LIMITS.maxBodyBytes + 1) }), deps());
    expect(declared.status).toBe(413);
  });

  it("429 with Retry-After when the per-IP limit is hit, before the provider is called", async () => {
    const fetchMock = vi.fn(async () => chat(goodAnswer));
    const d = deps({ call: { env, fetch: fetchMock as never } });
    expect((await handleRealismRequest(post({ images: [okImage()] }), d)).status).toBe(200);
    expect((await handleRealismRequest(post({ images: [okImage()] }), d)).status).toBe(200);
    const res = await handleRealismRequest(post({ images: [okImage()] }), d);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("429 when the shared daily AI cap is used up, and shares the ai:day counter", async () => {
    const store = memoryStore();
    const fetchMock = vi.fn(async () => chat(goodAnswer));
    const d = deps({
      store,
      open: async () => ({
        ipLimiter: createLookupLimiter({ store, scope: "realism", perIpLimit: 50, dailyCap: Number.MAX_SAFE_INTEGER }),
        dailyLimiter: createDailyLimiter({ store, scope: "ai", cap: 1 }),
      }),
      call: { env, fetch: fetchMock as never },
    });
    expect((await handleRealismRequest(post({ images: [okImage()] }), d)).status).toBe(200);
    const res = await handleRealismRequest(post({ images: [okImage()] }), d);
    expect(res.status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect([...store.counts.keys()].some((k) => k.startsWith("ai:day:"))).toBe(true);
  });

  it("503 unavailable (provider not called) when the counters can't be reached", async () => {
    const fetchMock = vi.fn();
    const res = await handleRealismRequest(
      post({ images: [okImage()] }),
      deps({ open: async () => { throw new Error("db down"); }, call: { env, fetch: fetchMock as never } }),
    );
    expect(res.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("invalid model JSON: retry once, then 200 with unclear", async () => {
    const fetchMock = vi.fn(async () => chat("nope"));
    const res = await handleRealismRequest(post({ images: [okImage()] }), deps({ call: { env, fetch: fetchMock as never } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ unclear: true, realism: "borderline" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("model error: 502, with the fallback model offered to the provider, and no key or picture in the answer", async () => {
    const fetchMock = vi.fn(async () => new Response("boom", { status: 500 }));
    const res = await handleRealismRequest(
      post({ images: [okImage()] }),
      deps({ call: { env: { ...env, OPENROUTER_FALLBACK_MODEL: "vendor/backup" }, fetch: fetchMock as never } }),
    );
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).not.toContain(KEY);
    expect(text).not.toContain("base64");
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.models).toContain("vendor/backup");
  });

  it("logs token counts only, never the pictures", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const fetchMock = vi.fn(async () => chat(goodAnswer, { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }));
    await handleRealismRequest(post({ images: [okImage()] }), deps({ call: { env, fetch: fetchMock as never } }));
    const logged = info.mock.calls.flat().join(" ");
    expect(logged).toContain("total=15");
    expect(logged).not.toContain("base64");
    info.mockRestore();
  });
});

describe("createDailyLimiter", () => {
  it("counts under <scope>:day: and throws RateLimitError over the cap", async () => {
    const store = memoryStore();
    const l = createDailyLimiter({ store, scope: "ai", cap: 1, now: () => 0 });
    await l.check();
    await expect(l.check()).rejects.toBeInstanceOf(RateLimitError);
    expect([...store.counts.keys()]).toEqual(["ai:day:0"]);
  });
});
