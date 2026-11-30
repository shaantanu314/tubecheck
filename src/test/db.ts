import { randomBytes } from "node:crypto";
import { MongoClient, type Db } from "mongodb";
import { afterAll } from "vitest";

/**
 * Throwaway database for DB tests. Reads MONGODB_URI_TEST (set in CI; absent locally,
 * in which case wrap DB tests in describe.skipIf(!process.env.MONGODB_URI_TEST)).
 * Call inside a describe block: the database `tubecheck_ci_<random>` is created lazily
 * on first use and dropped in afterAll. Nothing connects if the tests are skipped.
 */
export function useTestDb(): () => Db {
  const name = `tubecheck_ci_${randomBytes(6).toString("hex")}`;
  let client: MongoClient | undefined;
  let db: Db | undefined;

  afterAll(async () => {
    try {
      if (db) await db.dropDatabase();
    } finally {
      await client?.close();
    }
  });

  return () => {
    if (!db) {
      const uri = process.env.MONGODB_URI_TEST;
      if (!uri) throw new Error("MONGODB_URI_TEST is not set");
      client = new MongoClient(uri);
      db = client.db(name);
    }
    return db;
  };
}
