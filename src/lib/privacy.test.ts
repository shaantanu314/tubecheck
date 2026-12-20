import { describe, expect, it } from "vitest";
import { NO_SALE_OR_SHARING_STATEMENT, STORED_DATA } from "./privacy";

const textOf = (id: string) => {
  const entry = STORED_DATA.find((e) => e.id === id);
  expect(entry).toBeDefined();
  return `${entry!.label} ${entry!.details}`.toLowerCase();
};

describe("stored-data disclosure", () => {
  it("has exactly seven stored-data entries and no extras", () => {
    expect(STORED_DATA).toHaveLength(7);
    expect(new Set(STORED_DATA.map((e) => e.id)).size).toBe(7);
  });

  it("has an entry covering account email", () => {
    expect(textOf("account-email")).toMatch(/email/);
    expect(textOf("account-email")).toMatch(/account/);
  });

  it("has an entry covering saved scans", () => {
    expect(textOf("saved-scans")).toMatch(/saved scans/);
  });

  it("has an entry covering action items", () => {
    expect(textOf("action-items")).toMatch(/action items/);
    expect(textOf("action-items")).toMatch(/status/);
  });

  it("has an entry covering waitlist email and consent", () => {
    expect(textOf("waitlist")).toMatch(/waitlist/);
    expect(textOf("waitlist")).toMatch(/email/);
    expect(textOf("waitlist")).toMatch(/consent|agreed/);
  });

  it("has an entry covering encrypted OAuth tokens", () => {
    expect(textOf("oauth-tokens")).toMatch(/oauth|google/);
    expect(textOf("oauth-tokens")).toMatch(/token/);
    expect(textOf("oauth-tokens")).toMatch(/encrypted/);
  });

  it("has an entry covering caption text of the user's own videos", () => {
    expect(textOf("captions")).toMatch(/caption|transcript/);
    expect(textOf("captions")).toMatch(/own|you own/);
  });

  it("has an entry covering the watch-time cache", () => {
    expect(textOf("watch-time-cache")).toMatch(/watch time|watch-time/);
    expect(textOf("watch-time-cache")).toMatch(/cach/);
  });

  it("exports a statement that nothing is sold or shared", () => {
    expect(NO_SALE_OR_SHARING_STATEMENT).toMatch(/does not sell|never sells|not sell/);
    expect(NO_SALE_OR_SHARING_STATEMENT).toMatch(/shar/);
  });
});
