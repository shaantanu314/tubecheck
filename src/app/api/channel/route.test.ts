import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const saved = process.env.YOUTUBE_API_KEY;
afterEach(() => {
  vi.unstubAllGlobals();
  if (saved === undefined) delete process.env.YOUTUBE_API_KEY;
  else process.env.YOUTUBE_API_KEY = saved;
});

const call = (qs: string) => GET(new Request(`http://localhost/api/channel${qs}`));

describe("GET /api/channel", () => {
  it("returns 503 with a friendly message when YOUTUBE_API_KEY is missing", async () => {
    delete process.env.YOUTUBE_API_KEY;
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const res = await call("?input=@MrBeast");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "YouTube lookups are not configured yet" });
    expect(f).not.toHaveBeenCalled();
  });

  it.each(["", "?input=", "?input=%20%20", `?input=${"a".repeat(201)}`])("returns 400 for %j", async (qs) => {
    process.env.YOUTUBE_API_KEY = "secret-key";
    const res = await call(qs);
    expect(res.status).toBe(400);
  });

  it("returns 400 for input that isn't a channel", async () => {
    process.env.YOUTUBE_API_KEY = "secret-key";
    const res = await call("?input=not-a-channel");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/channel/i);
  });

  it("maps upstream quota errors to 429 and never echoes the key", async () => {
    process.env.YOUTUBE_API_KEY = "secret-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { errors: [{ reason: "quotaExceeded" }] } }), { status: 403 })),
    );
    const res = await call("?input=@MrBeast");
    expect(res.status).toBe(429);
    expect(JSON.stringify(await res.json())).not.toContain("secret-key");
  });
});
