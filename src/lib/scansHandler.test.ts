// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { result, uploads } from "@/test/reportFixture";
import { RateLimitError } from "./rateLimit";
import { ChannelLimitError, StorageLimitError, type ScanStore } from "./scans";
import { handleDeleteScan, handleRemoveChannel, handleSaveScan, handleSetDeepAudit, handleUpdateActionItem, type ScanApiDeps } from "./scansHandler";
import { buildSaveScanInput, SCAN_LIMITS } from "./scanTypes";
import { UnauthorizedError } from "./session";

function fakeStore(over: Partial<ScanStore> = {}): ScanStore {
  return {
    save: vi.fn(async (_u, i) => ({ scanId: "64b7f0c2a1d3e4f5a6b7c8d9", channelId: i.channelId })),
    listChannels: vi.fn(async () => []),
    listScans: vi.fn(async () => []),
    getScan: vi.fn(async () => null),
    deleteScan: vi.fn(async () => true),
    removeChannel: vi.fn(async () => true),
    setDeepAudit: vi.fn(async () => true),
    listActionItems: vi.fn(async () => []),
    updateActionItem: vi.fn(async () => null),
    ensureActionItems: vi.fn(async () => []),
    ...over,
  };
}
function deps(store: ScanStore, signedIn = true): ScanApiDeps {
  return {
    requireUser: async () => {
      if (!signedIn) throw new UnauthorizedError();
      return { id: "user-a" };
    },
    store: async () => store,
  };
}
const body = () => buildSaveScanInput({ channelId: "UCabc", channelTitle: "My Channel", uploads, result });
const post = (b: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/scans", { method: "POST", headers, body: typeof b === "string" ? b : JSON.stringify(b) });
const del = () => new Request("http://localhost/api/x", { method: "DELETE" });
const SCAN = "64b7f0c2a1d3e4f5a6b7c8d9";

describe("POST /api/scans", () => {
  it("401s when signed out, before reading the body or touching the store", async () => {
    const store = fakeStore();
    const res = await handleSaveScan(post(body()), deps(store, false));
    expect(res.status).toBe(401);
    expect(store.save).not.toHaveBeenCalled();
  });

  it("saves for the session user (never an id from the body) and returns 201", async () => {
    const store = fakeStore();
    const res = await handleSaveScan(post({ ...body(), userId: "someone-else" }), deps(store));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ scanId: SCAN, channelId: "UCabc" });
    const [userId, saved] = (store.save as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(userId).toBe("user-a");
    expect(saved).not.toHaveProperty("userId");
  });

  it("429s with Retry-After when the user is over the save limit, before reading the body or saving", async () => {
    const store = fakeStore();
    const limitSaves = vi.fn(async () => {
      throw new RateLimitError("Too many saves.", 120);
    });
    const res = await handleSaveScan(post(body()), { ...deps(store), limitSaves });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("120");
    expect(limitSaves).toHaveBeenCalledWith("user-a");
    expect(store.save).not.toHaveBeenCalled();
  });

  it("does not count a save for a signed-out request", async () => {
    const limitSaves = vi.fn(async () => {});
    await handleSaveScan(post(body()), { ...deps(fakeStore(), false), limitSaves });
    expect(limitSaves).not.toHaveBeenCalled();
  });

  it("413s with a clear message when the account's storage is full", async () => {
    const store = fakeStore({
      save: vi.fn(async () => {
        throw new StorageLimitError();
      }),
    });
    const res = await handleSaveScan(post(body()), deps(store));
    expect(res.status).toBe(413);
    expect((await res.json()).error).toMatch(/storage limit/i);
  });

  it("400s on bad JSON and invalid bodies, 413 on oversized ones", async () => {
    const store = fakeStore();
    expect((await handleSaveScan(post("{nope"), deps(store))).status).toBe(400);
    expect((await handleSaveScan(post({ ...body(), channelId: "../x" }), deps(store))).status).toBe(400);
    expect((await handleSaveScan(post("x".repeat(SCAN_LIMITS.maxBodyBytes + 5)), deps(store))).status).toBe(413);
    expect((await handleSaveScan(post("{}", { "content-length": String(SCAN_LIMITS.maxBodyBytes + 1) }), deps(store))).status).toBe(413);
    expect(store.save).not.toHaveBeenCalled();
  });

  it("409s at the channel limit and 503s when the database fails", async () => {
    expect((await handleSaveScan(post(body()), deps(fakeStore({ save: async () => { throw new ChannelLimitError(); } })))).status).toBe(409);
    const res = await handleSaveScan(post(body()), deps(fakeStore({ save: async () => { throw new Error("mongo down"); } })));
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain("mongo");
  });
});

describe("DELETE /api/scans/[scanId] and /api/channels/[channelId]", () => {
  it("401 when signed out", async () => {
    const store = fakeStore();
    expect((await handleDeleteScan(del(), SCAN, deps(store, false))).status).toBe(401);
    expect((await handleRemoveChannel(del(), "UCabc", deps(store, false))).status).toBe(401);
    expect(store.deleteScan).not.toHaveBeenCalled();
    expect(store.removeChannel).not.toHaveBeenCalled();
  });

  it("deletes only for the session user and 404s when it isn't theirs", async () => {
    const store = fakeStore();
    expect((await handleDeleteScan(del(), SCAN, deps(store))).status).toBe(200);
    expect(store.deleteScan).toHaveBeenCalledWith("user-a", SCAN);
    expect((await handleRemoveChannel(del(), "UCabc", deps(store))).status).toBe(200);
    expect(store.removeChannel).toHaveBeenCalledWith("user-a", "UCabc");

    const none = fakeStore({ deleteScan: async () => false, removeChannel: async () => false });
    expect((await handleDeleteScan(del(), SCAN, deps(none))).status).toBe(404);
    expect((await handleRemoveChannel(del(), "UCabc", deps(none))).status).toBe(404);
  });

  it("404s malformed ids without touching the store", async () => {
    const store = fakeStore();
    expect((await handleDeleteScan(del(), "not-an-id", deps(store))).status).toBe(404);
    expect((await handleRemoveChannel(del(), "a b", deps(store))).status).toBe(404);
    expect(store.deleteScan).not.toHaveBeenCalled();
    expect(store.removeChannel).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/scans/<id> (deep-audit selection)", () => {
  const patch = (b: unknown) => new Request("http://localhost/api/scans/x", { method: "PATCH", body: typeof b === "string" ? b : JSON.stringify(b) });

  it("saves a selection of at most 5 videos for the signed-in user's own scan", async () => {
    const store = fakeStore();
    const res = await handleSetDeepAudit(patch({ deepAudit: ["a1", "b2"], userId: "someone-else" }), SCAN, deps(store));
    expect(res.status).toBe(200);
    expect(store.setDeepAudit).toHaveBeenCalledWith("user-a", SCAN, ["a1", "b2"]);
  });

  it("401s when signed out, 404s for another user's or an invalid scan id", async () => {
    const store = fakeStore({ setDeepAudit: vi.fn(async () => false) });
    expect((await handleSetDeepAudit(patch({ deepAudit: [] }), SCAN, deps(store, false))).status).toBe(401);
    expect((await handleSetDeepAudit(patch({ deepAudit: [] }), SCAN, deps(store))).status).toBe(404);
    expect((await handleSetDeepAudit(patch({ deepAudit: [] }), "not-an-id", deps(store))).status).toBe(404);
  });

  it("rejects more than 5 videos, duplicates, bad ids and bad JSON", async () => {
    const store = fakeStore();
    for (const b of [{ deepAudit: ["a", "b", "c", "d", "e", "f"] }, { deepAudit: ["a", "a"] }, { deepAudit: ["a$"] }, { nope: 1 }, "{bad"]) {
      expect((await handleSetDeepAudit(patch(b), SCAN, deps(store))).status).toBe(400);
    }
    expect(store.setDeepAudit).not.toHaveBeenCalled();
  });

  it("saves the selection with a new scan and refuses a 6-video one", async () => {
    const store = fakeStore();
    const ok = await handleSaveScan(post({ ...body(), deepAudit: ["a1", "b2"] }), deps(store));
    expect(ok.status).toBe(201);
    expect((store.save as ReturnType<typeof vi.fn>).mock.calls[0][1].deepAudit).toEqual(["a1", "b2"]);
    const bad = await handleSaveScan(post({ ...body(), deepAudit: ["a", "b", "c", "d", "e", "f"] }), deps(fakeStore()));
    expect(bad.status).toBe(400);
  });
});

describe("PATCH /api/action-items/[itemId]", () => {
  const patch = (b: unknown) => new Request("http://localhost/api/action-items/x", { method: "PATCH", body: typeof b === "string" ? b : JSON.stringify(b) });
  const item = { id: SCAN, channelId: "UCabc", key: "plan:titleTemplate", signal: "titleTemplate", videoIds: [], title: "t", detail: "d", impact: 5, status: "done", note: "", createdAt: "x", updatedAt: "y" };

  it("401 when signed out, without touching the store", async () => {
    const store = fakeStore();
    expect((await handleUpdateActionItem(patch({ status: "done" }), SCAN, deps(store, false))).status).toBe(401);
    expect(store.updateActionItem).not.toHaveBeenCalled();
  });

  it("updates for the session user only and returns the item", async () => {
    const store = fakeStore({ updateActionItem: vi.fn(async () => item as never) });
    const res = await handleUpdateActionItem(patch({ status: "done", note: "ok" }), SCAN, deps(store));
    expect(res.status).toBe(200);
    expect((await res.json()).item.status).toBe("done");
    expect(store.updateActionItem).toHaveBeenCalledWith("user-a", SCAN, { status: "done", note: "ok" });
  });

  it("404 when the item isn't theirs, and for malformed ids", async () => {
    expect((await handleUpdateActionItem(patch({ status: "done" }), SCAN, deps(fakeStore()))).status).toBe(404);
    const store = fakeStore();
    expect((await handleUpdateActionItem(patch({ status: "done" }), "{ $ne: 1 }", deps(store))).status).toBe(404);
    expect(store.updateActionItem).not.toHaveBeenCalled();
  });

  it("400 for invalid statuses, empty and extra fields, and bad JSON", async () => {
    const store = fakeStore();
    for (const bad of [{ status: "archived" }, {}, { status: "done", userId: "x" }, { note: "x".repeat(501) }, { note: 5 }, "{nope"]) {
      expect((await handleUpdateActionItem(patch(bad), SCAN, deps(store))).status).toBe(400);
    }
    expect(store.updateActionItem).not.toHaveBeenCalled();
  });
});
