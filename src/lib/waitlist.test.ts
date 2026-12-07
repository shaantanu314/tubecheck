// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { UnauthorizedError } from "./session";
import { handleWaitlist, type WaitlistEntry, type WaitlistStore } from "./waitlist";

const UC = "UCabcdefghijklmnopqrstuv";
const user = (id: string) => ({ id, email: `${id}@example.com`, name: "Ann Example", image: "https://img.example/a.png" });

function memory(): WaitlistStore & { entries: WaitlistEntry[] } {
  const entries: WaitlistEntry[] = [];
  return {
    entries,
    async add(e) {
      if (entries.some((x) => x.userId === e.userId)) return { created: false };
      entries.push(e);
      return { created: true };
    },
    async has(userId) {
      return entries.some((x) => x.userId === userId);
    },
  };
}

function setup(userId = "u1") {
  const store = memory();
  const requireUser = vi.fn(async () => user(userId));
  const deps = { requireUser, store: async () => store, now: () => new Date("2026-12-06T10:00:00Z") };
  return { store, requireUser, deps };
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://tubecheck.example/api/waitlist", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const get = () => new Request("https://tubecheck.example/api/waitlist");

describe("/api/waitlist", () => {
  it("stores only the user id, the account email from the session, the channel and the consent time", async () => {
    const { store, deps } = setup();
    const res = await handleWaitlist(post({ channelId: UC, consent: true, email: "evil@example.com", name: "x" }), deps);
    expect(res.status).toBe(201);
    expect(store.entries).toEqual([{ userId: "u1", channelId: UC, email: "u1@example.com", consentAt: new Date("2026-12-06T10:00:00Z") }]);
    expect(Object.keys(store.entries[0]).sort()).toEqual(["channelId", "consentAt", "email", "userId"]);
  });

  it("requires the consent box: missing, false or non-boolean consent is refused and nothing is stored", async () => {
    const { store, deps } = setup();
    for (const body of [{ channelId: UC }, { channelId: UC, consent: false }, { channelId: UC, consent: "true" }, { channelId: UC, consent: 1 }]) {
      expect((await handleWaitlist(post(body), deps)).status).toBe(400);
    }
    expect(store.entries).toEqual([]);
  });

  it("allows one entry per user: joining again changes nothing", async () => {
    const { store, deps } = setup();
    expect((await handleWaitlist(post({ channelId: UC, consent: true }), deps)).status).toBe(201);
    const again = await handleWaitlist(post({ channelId: "UCotherotherotherother1", consent: true }), deps);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ joined: true, created: false });
    expect(store.entries).toHaveLength(1);
    expect(store.entries[0].channelId).toBe(UC);
  });

  it("GET says whether this user (and only this user) is on the list", async () => {
    const { store, deps } = setup("u1");
    expect(await (await handleWaitlist(get(), deps)).json()).toEqual({ joined: false });
    store.entries.push({ userId: "someone-else", channelId: UC, email: "x@y.z", consentAt: new Date() });
    expect(await (await handleWaitlist(get(), deps)).json()).toEqual({ joined: false });
    await handleWaitlist(post({ channelId: UC, consent: true }), deps);
    expect(await (await handleWaitlist(get(), deps)).json()).toEqual({ joined: true });
  });

  it("answers 401 when signed out, 403 for a cross-site POST, 405 for other methods, 413/400 for bad bodies", async () => {
    const { store, deps, requireUser } = setup();
    requireUser.mockRejectedValueOnce(new UnauthorizedError());
    expect((await handleWaitlist(post({ channelId: UC, consent: true }), deps)).status).toBe(401);
    expect((await handleWaitlist(post({ channelId: UC, consent: true }, { origin: "https://evil.example" }), deps)).status).toBe(403);
    expect((await handleWaitlist(new Request("https://tubecheck.example/api/waitlist", { method: "DELETE" }), deps)).status).toBe(405);
    expect((await handleWaitlist(post({ channelId: UC, consent: true, pad: "x".repeat(2000) }), deps)).status).toBe(413);
    expect((await handleWaitlist(post("not json"), deps)).status).toBe(400);
    expect((await handleWaitlist(post({ channelId: "bad id!", consent: true }), deps)).status).toBe(400);
    expect(store.entries).toEqual([]);
  });

  it("answers 503 when the store is down", async () => {
    const { deps } = setup();
    const res = await handleWaitlist(post({ channelId: UC, consent: true }), { ...deps, store: async () => Promise.reject(new Error("mongo down")) });
    expect(res.status).toBe(503);
  });
});
