import { describe, expect, it, vi } from "vitest";
import { RealismRequestError, realismErrorMessage, requestRealism } from "./realismClient";

const ok = { realism: "stylised", mistakableForReal: false, hasRealisticPerson: false, reason: "A cartoon.", confidence: "high", unclear: false };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("requestRealism", () => {
  it("posts the pictures and kind to /api/realism and returns the validated answer", async () => {
    const f = vi.fn().mockResolvedValue(reply(ok));
    const out = await requestRealism(["data:image/jpeg;base64,AAAA"], "thumbnail", f as never);
    expect(out).toEqual(ok);
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/realism");
    expect(JSON.parse(init.body as string)).toEqual({ images: ["data:image/jpeg;base64,AAAA"], kind: "thumbnail" });
  });

  it("turns failures into plain messages", async () => {
    const run = (r: Response | Error) => requestRealism(["x"], "image", (r instanceof Error ? vi.fn().mockRejectedValue(r) : vi.fn().mockResolvedValue(r)) as never);
    await expect(run(reply({ error: "no", code: "not_configured" }, 503))).rejects.toThrow(/isn't switched on/);
    await expect(run(reply({ error: "You've reached the limit of 10 realism checks per hour." }, 429))).rejects.toThrow(/limit of 10/);
    await expect(run(reply({ error: "boom" }, 502))).rejects.toThrow(/didn't work this time/);
    await expect(run(reply({ nonsense: true }))).rejects.toBeInstanceOf(RealismRequestError);
    await expect(run(new Error("offline"))).rejects.toThrow(/Couldn't reach/);
  });

  it("maps statuses", () => {
    expect(realismErrorMessage(413)).toMatch(/couldn't be sent/);
    expect(realismErrorMessage(500)).toMatch(/answer the question yourself/);
  });
});
