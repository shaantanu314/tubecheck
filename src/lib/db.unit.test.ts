import { afterEach, describe, expect, it } from "vitest";
import { getClient, getDb } from "./db";

describe("db config (no connection)", () => {
  const saved = { uri: process.env.MONGODB_URI, name: process.env.MONGODB_DB };
  afterEach(() => {
    process.env.MONGODB_URI = saved.uri;
    process.env.MONGODB_DB = saved.name;
    if (saved.uri === undefined) delete process.env.MONGODB_URI;
    if (saved.name === undefined) delete process.env.MONGODB_DB;
  });

  it("rejects when MONGODB_URI is missing instead of connecting", async () => {
    delete process.env.MONGODB_URI;
    await expect(getClient()).rejects.toThrow(/MONGODB_URI/);
  });

  it("rejects when MONGODB_DB is missing (no hard-coded database name)", async () => {
    delete process.env.MONGODB_DB;
    await expect(getDb()).rejects.toThrow(/MONGODB_DB/);
  });
});
