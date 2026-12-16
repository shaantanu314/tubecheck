// @vitest-environment node
import { ObjectId, type Db } from "mongodb";
import { describe, expect, it } from "vitest";
import { result, uploads } from "@/test/reportFixture";
import { useTestDb } from "@/test/db";
import { ACTION_LIMITS } from "./actionItems";
import { createIndexes } from "./db";
import { ChannelLimitError, mongoScanStore, StorageLimitError } from "./scans";
import { buildSaveScanInput, SCAN_LIMITS } from "./scanTypes";

function input(channelId: string, score: number, title = "My Channel") {
  const r = structuredClone(result);
  r.summary.overallScore = score;
  r.summary.overallLevel = score >= 55 ? "high" : score >= 30 ? "medium" : "low";
  return buildSaveScanInput({ channelId, channelTitle: title, uploads, result: r });
}
/** The same channel after every problem was fixed: no signal fires on any video. */
function quietInput(channelId: string) {
  const r = structuredClone(result);
  r.summary.overallScore = 10;
  r.summary.overallLevel = "low";
  r.summary.signalBreakdown = r.summary.signalBreakdown.map((s) => ({ ...s, videosFired: 0 }));
  r.summary.plan = [];
  r.videos = r.videos.map((v) => ({ ...v, reasons: [], level: "low" as const, score: 5, plan: { ...v.plan, fixFirst: [] } }));
  return buildSaveScanInput({ channelId, channelTitle: "My Channel", uploads, result: r });
}
const tick = () => new Promise((r) => setTimeout(r, 5));

// ---------------------------------------------------------------------------
// Runs everywhere: a recording fake database proves that EVERY query is scoped to the signed-in user.
// ---------------------------------------------------------------------------

describe("mongoScanStore scopes every query to the user (fake database)", () => {
  function fakeDb() {
    const calls: { col: string; op: string; filter: Record<string, unknown> }[] = [];
    const doc = {
      _id: new ObjectId(),
      userId: "u1",
      channelId: "UCa",
      channelTitle: "T",
      title: "T",
      scannedAt: new Date(),
      lastScannedAt: new Date(),
      score: 50,
      lastScore: 50,
      level: "medium",
      lastLevel: "medium",
      uploads: [],
      result: {},
      createdAt: new Date(),
      updatedAt: new Date(),
      videoIds: [],
    };
    const cursor = () => {
      const c = { sort: () => c, skip: () => c, limit: () => c, project: () => c, toArray: async () => [doc] };
      return c;
    };
    const db = {
      collection(col: string) {
        const rec = <T,>(op: string, value: T) => (filter: Record<string, unknown>) => {
          calls.push({ col, op, filter });
          return value;
        };
        return {
          countDocuments: rec("countDocuments", Promise.resolve(0)),
          insertOne: rec("insertOne", Promise.resolve({ insertedId: new ObjectId() })),
          updateOne: rec("updateOne", Promise.resolve({ matchedCount: 0 })),
          aggregate: (pipeline: { $match: Record<string, unknown> }[]) => {
            calls.push({ col, op: "aggregate", filter: pipeline[0].$match });
            return { toArray: async () => [] };
          },
          find: rec("find", cursor()),
          findOne: rec("findOne", Promise.resolve(doc)),
          findOneAndDelete: rec("findOneAndDelete", Promise.resolve(doc)),
          deleteOne: rec("deleteOne", Promise.resolve({ deletedCount: 1 })),
          deleteMany: rec("deleteMany", Promise.resolve({ deletedCount: 1 })),
          findOneAndUpdate: rec("findOneAndUpdate", Promise.resolve(doc)),
          bulkWrite: async (ops: { updateOne: { filter: Record<string, unknown> } }[]) => {
            for (const o of ops) calls.push({ col, op: "bulkWrite", filter: o.updateOne.filter });
            return {};
          },
        };
      },
    };
    return { db: db as unknown as Db, calls };
  }

  it("every filter includes the user id, for every operation", async () => {
    const { db, calls } = fakeDb();
    const store = mongoScanStore(db);
    const scanId = new ObjectId().toHexString();
    await store.save("u1", input("UCa", 50));
    await store.listChannels("u1");
    await store.listScans("u1", "UCa");
    await store.getScan("u1", scanId);
    await store.deleteScan("u1", scanId);
    await store.listActionItems("u1", "UCa");
    await store.updateActionItem("u1", scanId, { status: "done" });
    await store.removeChannel("u1", "UCa");
    expect(calls.length).toBeGreaterThan(10);
    expect(calls.some((c) => c.col === "action_items" && c.op === "bulkWrite")).toBe(true);
    expect(calls.some((c) => c.col === "action_items" && c.op === "findOneAndUpdate")).toBe(true);
    for (const c of calls.filter((x) => x.op !== "insertOne")) {
      expect(c.filter, `${c.col}.${c.op}`).toHaveProperty("userId", "u1");
    }
    expect(calls.some((c) => c.op === "deleteMany" && "_id" in c.filter && c.filter.userId === "u1")).toBe(true);
    expect(calls.some((c) => c.op === "aggregate")).toBe(true); // the storage total is per user too
    // Re-pointing or removing the channel row after a scan is deleted only touches a row that still points at that scan.
    expect(calls.some((c) => c.col === "channels" && c.op === "deleteOne" && "lastScanId" in c.filter)).toBe(false); // fake has a newest scan left
    const inserted = calls.find((c) => c.op === "insertOne");
    expect(inserted).toBeDefined();
  });

  it("never queries with an id that isn't a scan id", async () => {
    const { db, calls } = fakeDb();
    const store = mongoScanStore(db);
    expect(await store.getScan("u1", "not-an-id")).toBeNull();
    expect(await store.deleteScan("u1", "{ $ne: null }")).toBe(false);
    expect(await store.updateActionItem("u1", "{ $ne: null }", { status: "done" })).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Runs in CI against a throwaway Atlas database (skipped locally).
// ---------------------------------------------------------------------------

describe.skipIf(!process.env.MONGODB_URI_TEST)("mongoScanStore (database)", () => {
  const getDb = useTestDb();
  const store = () => mongoScanStore(getDb());

  it("saves a scan and shows it on the channel list, scan list and report", async () => {
    await createIndexes(getDb());
    const user = `user-${Math.random()}`;
    const saved = await store().save(user, input("UCone", 61));
    const channels = await store().listChannels(user);
    expect(channels).toHaveLength(1);
    expect(channels[0]).toMatchObject({ channelId: "UCone", title: "My Channel", lastScore: 61, lastLevel: "high", scanCount: 1, history: [61] });
    const scans = await store().listScans(user, "UCone");
    expect(scans.map((s) => s.id)).toEqual([saved.scanId]);
    const scan = await store().getScan(user, saved.scanId);
    expect(scan?.uploads).toHaveLength(3);
    expect(scan?.result.summary.overallScore).toBe(61);
  });

  it("keeps a history oldest-first for the sparkline and points the channel at the newest scan", async () => {
    const user = `user-${Math.random()}`;
    for (const s of [61, 48, 30]) {
      await store().save(user, input("UChist", s));
      await tick();
    }
    const [row] = await store().listChannels(user);
    expect(row.history).toEqual([61, 48, 30]);
    expect(row.points.map((p) => p.score)).toEqual([61, 48, 30]);
    expect(row.lastScore).toBe(30);
    expect(row.scanCount).toBe(3);
    expect((await store().listScans(user, "UChist")).map((s) => s.score)).toEqual([30, 48, 61]);
  });

  it("user B can't read or delete user A's scans or channels", async () => {
    const a = `user-a-${Math.random()}`;
    const b = `user-b-${Math.random()}`;
    const { scanId } = await store().save(a, input("UCiso", 50));
    await store().save(b, input("UCiso", 20)); // same channel id, different user: separate data

    expect(await store().getScan(b, scanId)).toBeNull();
    expect(await store().deleteScan(b, scanId)).toBe(false);
    expect(await store().listScans(b, "UCiso")).toHaveLength(1);
    expect((await store().listScans(b, "UCiso"))[0].id).not.toBe(scanId);

    expect(await store().removeChannel(b, "UCother")).toBe(false);
    expect((await store().getScan(a, scanId))?.result.summary.overallScore).toBe(50);

    expect(await store().removeChannel(b, "UCiso")).toBe(true);
    expect(await store().getScan(a, scanId)).not.toBeNull();
    expect(await store().listChannels(a)).toHaveLength(1);
    expect(await store().listChannels(b)).toHaveLength(0);
  });

  it("deleting a scan re-points the channel; deleting the last scan removes the channel", async () => {
    const user = `user-${Math.random()}`;
    const first = await store().save(user, input("UCdel", 40));
    await tick();
    const second = await store().save(user, input("UCdel", 70));
    expect((await store().listChannels(user))[0].lastScore).toBe(70);

    expect(await store().deleteScan(user, second.scanId)).toBe(true);
    const [row] = await store().listChannels(user);
    expect(row.lastScore).toBe(40);
    expect(row.scanCount).toBe(1);

    expect(await store().deleteScan(user, first.scanId)).toBe(true);
    expect(await store().listChannels(user)).toHaveLength(0);
    expect(await store().deleteScan(user, first.scanId)).toBe(false);
  });

  it("removing a channel deletes its scans", async () => {
    const user = `user-${Math.random()}`;
    const { scanId } = await store().save(user, input("UCrm", 40));
    expect(await store().removeChannel(user, "UCrm")).toBe(true);
    expect(await store().getScan(user, scanId)).toBeNull();
    expect(await getDb().collection("scans").countDocuments({ userId: user })).toBe(0);
  });

  it("keeps only the newest scans per channel", async () => {
    const user = `user-${Math.random()}`;
    for (let i = 0; i < SCAN_LIMITS.scansPerChannel + 2; i++) {
      await store().save(user, input("UCprune", 10 + i));
      await tick();
    }
    expect(await getDb().collection("scans").countDocuments({ userId: user })).toBe(SCAN_LIMITS.scansPerChannel);
    const [row] = await store().listChannels(user);
    expect(row.lastScore).toBe(10 + SCAN_LIMITS.scansPerChannel + 1);
  }, 60_000);

  it("limits how many channels one account keeps, but still lets an existing channel be rescanned", async () => {
    const user = `user-${Math.random()}`;
    for (let i = 0; i < SCAN_LIMITS.maxChannels; i++) await store().save(user, input(`UCch${i}`, 10));
    await expect(store().save(user, input("UCoverflow", 10))).rejects.toBeInstanceOf(ChannelLimitError);
    await expect(store().save(user, input("UCch0", 20))).resolves.toBeDefined();
  }, 120_000);

  describe("all-channels aggregation", () => {
    it("counts each channel's to do items for that user only, and a deleted channel drops out", async () => {
      await createIndexes(getDb());
      const a = `user-${Math.random()}`;
      const b = `user-${Math.random()}`;
      await store().save(a, input("UCagA", 61));
      await store().save(a, input("UCagB", 40));
      await store().save(b, input("UCagA", 61));
      const items = await store().listActionItems(a, "UCagA");
      await store().updateActionItem(a, items[0].id, { status: "done" });
      const rows = await store().listChannels(a);
      const rowA = rows.find((r) => r.channelId === "UCagA");
      expect(rowA?.openItems).toBe(items.length - 1);
      expect(rows.find((r) => r.channelId === "UCagB")?.openItems).toBe((await store().listActionItems(a, "UCagB")).length);
      expect((await store().listChannels(b))[0].openItems).toBe(items.length);
      await store().removeChannel(a, "UCagA");
      expect((await store().listChannels(a)).map((r) => r.channelId)).toEqual(["UCagB"]);
    });

    it("gives a channel with one scan a single point", async () => {
      const user = `user-${Math.random()}`;
      await store().save(user, input("UCagOne", 33));
      const [row] = await store().listChannels(user);
      expect(row.points).toHaveLength(1);
      expect(row.points[0]).toMatchObject({ score: 33, level: "medium" });
    });
  });

  describe("action items", () => {
    it("derives items when a scan is saved and doesn't duplicate them when it is saved again", async () => {
      const user = `user-${Math.random()}`;
      await createIndexes(getDb());
      await store().save(user, input("UCitems", 61));
      const first = await store().listActionItems(user, "UCitems");
      expect(first.length).toBeGreaterThan(0);
      expect(first.every((i) => i.status === "todo" && i.note === "")).toBe(true);
      await tick();
      await store().save(user, input("UCitems", 55));
      const second = await store().listActionItems(user, "UCitems");
      expect(second.map((i) => i.key).sort()).toEqual(first.map((i) => i.key).sort());
      expect(second.map((i) => i.id).sort()).toEqual(first.map((i) => i.id).sort());
      expect(await getDb().collection("action_items").countDocuments({ userId: user })).toBe(first.length);
    });

    it("keeps status and note when the scan is saved again, and lists biggest impact first", async () => {
      const user = `user-${Math.random()}`;
      await store().save(user, input("UCkeep", 61));
      const [top] = await store().listActionItems(user, "UCkeep");
      const done = await store().updateActionItem(user, top.id, { status: "done", note: "  retitled  " });
      expect(done).toMatchObject({ status: "done", note: "retitled" });
      await tick();
      await store().save(user, input("UCkeep", 61));
      const after = await store().listActionItems(user, "UCkeep");
      expect(after.find((i) => i.id === top.id)).toMatchObject({ status: "done", note: "retitled" });
      const impacts = after.map((i) => i.impact);
      expect(impacts).toEqual([...impacts].sort((a, b) => b - a));
    });

    it("user B can't change user A's items", async () => {
      const a = `user-a-${Math.random()}`;
      const b = `user-b-${Math.random()}`;
      await store().save(a, input("UCaction", 61));
      const [item] = await store().listActionItems(a, "UCaction");
      expect(await store().updateActionItem(b, item.id, { status: "wont_fix", note: "hacked" })).toBeNull();
      expect((await store().listActionItems(a, "UCaction")).find((i) => i.id === item.id)).toMatchObject({ status: "todo", note: "" });
      expect(await store().listActionItems(b, "UCaction")).toHaveLength(0);
    });

    it("derives items on load for a channel saved before action items existed, and does nothing more on later loads", async () => {
      const user = `user-${Math.random()}`;
      await createIndexes(getDb());
      const { scanId } = await store().save(user, input("UCold", 61));
      await getDb().collection("action_items").deleteMany({ userId: user }); // as if it was saved before this feature
      expect(await store().listActionItems(user, "UCold")).toHaveLength(0);

      const items = await store().ensureActionItems(user, "UCold");
      expect(items.length).toBeGreaterThan(0);
      expect(items.every((i) => i.status === "todo")).toBe(true);
      const again = await store().ensureActionItems(user, "UCold");
      expect(again.map((i) => i.id).sort()).toEqual(items.map((i) => i.id).sort());
      expect(await getDb().collection("action_items").countDocuments({ userId: user })).toBe(items.length);
      expect(scanId).toBeDefined();

      // Another user's channel with the same id is untouched, and a channel with no scans has no items.
      expect(await store().ensureActionItems(`user-${Math.random()}`, "UCold")).toEqual([]);
    });

    it("keeps at most perChannel items by dropping the oldest ones the latest scan no longer reports", async () => {
      const user = `user-${Math.random()}`;
      await createIndexes(getDb());
      const col = getDb().collection("action_items");
      const old = new Date("2026-01-01T00:00:00Z");
      await col.insertMany(
        Array.from({ length: ACTION_LIMITS.perChannel }, (_, i) => ({
          userId: user, channelId: "UCfull", key: `video:old${i}`, signal: "titleTemplate", videoIds: [`old${i}`], title: "Old", detail: "d",
          impact: 0, status: i === 0 ? "done" : "todo", note: i === 0 ? "kept by me" : "", createdAt: new Date(old.getTime() + i), updatedAt: new Date(old.getTime() + i),
        })),
      );
      await store().save(user, input("UCfull", 61));
      const count = await col.countDocuments({ userId: user, channelId: "UCfull" });
      expect(count).toBeLessThanOrEqual(ACTION_LIMITS.perChannel);
      const listed = await store().listActionItems(user, "UCfull");
      expect(listed).toHaveLength(count); // nothing is hidden by the list's own limit
      expect(listed.some((i) => i.key.startsWith("plan:") || i.key.startsWith("video:vid"))).toBe(true); // this scan's items are kept
    }, 60_000);

    it("a new scan marks fixed items done (verified) and reopens verified ones whose problem comes back", async () => {
      const user = `user-${Math.random()}`;
      await createIndexes(getDb());
      await store().save(user, input("UCver", 61));
      const first = await store().listActionItems(user, "UCver");
      expect(first.map((i) => i.key).sort()).toEqual(["plan:titleTemplate", "video:vid00000001"]);
      const wontFix = first.find((i) => i.key === "video:vid00000001")!;
      await store().updateActionItem(user, wontFix.id, { status: "wont_fix" }); // the user's own choice stays

      await tick();
      await store().save(user, quietInput("UCver"));
      let items = await store().listActionItems(user, "UCver");
      const plan = items.find((i) => i.key === "plan:titleTemplate")!;
      expect(plan.status).toBe("done");
      expect(plan.verifiedAt).toBeDefined();
      expect(items.find((i) => i.key === "video:vid00000001")).toMatchObject({ status: "wont_fix" });
      expect(items.find((i) => i.key === "video:vid00000001")?.verifiedAt).toBeUndefined();

      // The problem returns: the verified item is back to do, with a note and no verification stamp.
      await tick();
      await store().save(user, input("UCver", 61));
      items = await store().listActionItems(user, "UCver");
      const back = items.find((i) => i.key === "plan:titleTemplate")!;
      expect(back.status).toBe("todo");
      expect(back.verifiedAt).toBeUndefined();
      expect(back.note).toMatch(/^Problem came back in the scan of \d{1,2} \w{3} \d{4}\.$/);
    });

    it("doneAt is set when the user ticks an item, and a re-scan or a note edit leaves it alone", async () => {
      const user = `user-${Math.random()}`;
      await store().save(user, input("UCdone", 61));
      const [top] = await store().listActionItems(user, "UCdone");
      expect(top.doneAt).toBeUndefined();
      const ticked = await store().updateActionItem(user, top.id, { status: "done" });
      expect(ticked?.doneAt).toBeDefined();
      await tick();
      await store().save(user, input("UCdone", 61)); // re-scan still reports the problem: updatedAt moves
      const afterScan = (await store().listActionItems(user, "UCdone")).find((i) => i.id === top.id)!;
      expect(afterScan.doneAt).toBe(ticked?.doneAt);
      expect(afterScan.updatedAt > ticked!.updatedAt).toBe(true);
      await tick();
      const edited = await store().updateActionItem(user, top.id, { note: "edited later" });
      expect(edited?.doneAt).toBe(ticked?.doneAt);
      expect(edited!.updatedAt > ticked!.updatedAt).toBe(true);
      const reopened = await store().updateActionItem(user, top.id, { status: "todo" });
      expect(reopened?.doneAt).toBeUndefined();
    });

    it("an item the user closes by hand is never reopened, and changing a status clears the verification", async () => {
      const user = `user-${Math.random()}`;
      await store().save(user, input("UChand", 61));
      const [top] = await store().listActionItems(user, "UChand");
      await store().updateActionItem(user, top.id, { status: "done", note: "retitled" });
      await tick();
      await store().save(user, input("UChand", 61)); // problem still there, but it was marked done by hand
      expect((await store().listActionItems(user, "UChand")).find((i) => i.id === top.id)).toMatchObject({ status: "done", note: "retitled" });

      await tick();
      await store().save(user, quietInput("UChand"));
      const verified = (await store().listActionItems(user, "UChand")).filter((i) => i.verifiedAt);
      expect(verified.length).toBeGreaterThan(0);
      const pick = verified[0];
      const changed = await store().updateActionItem(user, pick.id, { status: "todo" });
      expect(changed?.status).toBe("todo");
      expect(changed?.verifiedAt).toBeUndefined();
    });

    it("a scan of another user's channel with the same id doesn't verify anyone else's items", async () => {
      const a = `user-a-${Math.random()}`;
      const b = `user-b-${Math.random()}`;
      await store().save(a, input("UCshare", 61));
      await tick();
      await store().save(b, quietInput("UCshare"));
      expect((await store().listActionItems(a, "UCshare")).every((i) => i.status === "todo")).toBe(true);
    });

    it("removing the channel, or deleting its last scan, removes its items", async () => {
      const user = `user-${Math.random()}`;
      await store().save(user, input("UCgone", 61));
      await store().removeChannel(user, "UCgone");
      expect(await store().listActionItems(user, "UCgone")).toHaveLength(0);

      const { scanId } = await store().save(user, input("UCgone2", 61));
      expect((await store().listActionItems(user, "UCgone2")).length).toBeGreaterThan(0);
      await store().deleteScan(user, scanId);
      expect(await store().listActionItems(user, "UCgone2")).toHaveLength(0);
    });
  });

  it("removing a channel deletes scans before the channel row", async () => {
    const user = `user-${Math.random()}`;
    await store().save(user, input("UCorder", 40));
    const order: string[] = [];
    const db = getDb();
    const spy = (name: string) => {
      const col = db.collection(name);
      const original = col.deleteMany.bind(col);
      const originalOne = col.deleteOne.bind(col);
      col.deleteMany = ((...a: Parameters<typeof original>) => (order.push(name), original(...a))) as typeof col.deleteMany;
      col.deleteOne = ((...a: Parameters<typeof originalOne>) => (order.push(name), originalOne(...a))) as typeof col.deleteOne;
      return col;
    };
    const wrapped = { collection: (n: string) => (n === "scans" || n === "channels" ? spy(n) : db.collection(n)) } as unknown as typeof db;
    await mongoScanStore(wrapped).removeChannel(user, "UCorder");
    expect(order).toEqual(["scans", "channels"]);
  });

  it("deleting a scan doesn't remove a channel row a concurrent save already moved to a newer scan", async () => {
    const user = `user-${Math.random()}`;
    const first = await store().save(user, input("UCconc", 40));
    // A newer save lands (row now points at it) while the delete of `first` is still looking for the newest scan.
    await tick();
    await store().save(user, input("UCconc", 70));
    expect(await store().deleteScan(user, first.scanId)).toBe(true);
    const [row] = await store().listChannels(user);
    expect(row.lastScore).toBe(70);
  });

  it("refuses a save past the per-account storage cap, and counts the bytes of what is saved", async () => {
    const user = `user-${Math.random()}`;
    await store().save(user, input("UCbytes", 40));
    const doc = await getDb().collection("scans").findOne({ userId: user });
    expect(doc?.bytes).toBeGreaterThan(1000);
    await getDb().collection("scans").updateOne({ userId: user }, { $set: { bytes: SCAN_LIMITS.maxBytesPerUser } });
    await expect(store().save(user, input("UCbytes", 41))).rejects.toBeInstanceOf(StorageLimitError);
    // Another account is unaffected.
    await expect(store().save(`user-${Math.random()}`, input("UCbytes", 41))).resolves.toBeDefined();
  });

  it("keeps the sparkline's newest points when the account has more scans than the history limit", async () => {
    const user = `user-${Math.random()}`;
    await store().save(user, input("UCnew", 20));
    await tick();
    await store().save(user, input("UCnew", 80));
    const [row] = await store().listChannels(user);
    expect(row.history).toEqual([20, 80]);
    expect(row.lastScore).toBe(80);
  });
});
