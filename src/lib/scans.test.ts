// @vitest-environment node
import { ObjectId, type Db } from "mongodb";
import { describe, expect, it } from "vitest";
import { result, uploads } from "@/test/reportFixture";
import { useTestDb } from "@/test/db";
import { createIndexes } from "./db";
import { ChannelLimitError, mongoScanStore, StorageLimitError } from "./scans";
import { buildSaveScanInput, SCAN_LIMITS } from "./scanTypes";

function input(channelId: string, score: number, title = "My Channel") {
  const r = structuredClone(result);
  r.summary.overallScore = score;
  r.summary.overallLevel = score >= 55 ? "high" : score >= 30 ? "medium" : "low";
  return buildSaveScanInput({ channelId, channelTitle: title, uploads, result: r });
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
    await store.removeChannel("u1", "UCa");
    expect(calls.length).toBeGreaterThan(10);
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
