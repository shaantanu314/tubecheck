// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SRC = path.join(ROOT, "src");
const GUARD = path.join(ROOT, "scripts", "guard.sh");

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(t|j)sx?$/.test(entry.name) ? [full] : [];
  });
}

function isClientFile(file: string): boolean {
  const head = fs.readFileSync(file, "utf8").split("\n", 5).join("\n");
  return /^['"]use client['"]/m.test(head);
}

describe("token crypto boundary", () => {
  it("no 'use client' file under src/ imports the token/crypto module or references BETTER_AUTH_SECRET", () => {
    const clientFiles = sourceFiles(SRC).filter(isClientFile);
    expect(clientFiles.length).toBeGreaterThan(0);

    const offences: string[] = [];
    for (const file of clientFiles) {
      const text = fs.readFileSync(file, "utf8");
      const relative = path.relative(ROOT, file);
      if (/(?:@\/lib\/|(?:\.\.?\/)+(?:lib\/)?)(?:tokenCrypto|youtubeAccountServer|youtubeAccount)(?=['"])/.test(text)) {
        offences.push(`${relative} imports the token/crypto module`);
      }
      if (/\bBETTER_AUTH_SECRET\b/.test(text)) {
        offences.push(`${relative} references BETTER_AUTH_SECRET`);
      }
    }
    expect(offences).toEqual([]);
  });

  it("guard.sh rule 4 rejects imports of the token/crypto module and other server-only modules from client files", () => {
    const guard = fs.readFileSync(GUARD, "utf8");
    const rule = guard
      .split("\n")
      .find((line) => line.includes("grep -qE") && line.includes("tokenCrypto"));
    expect(rule).toBeDefined();

    const match = rule!.match(/grep -qE (['"])(.*?)\1 "\$f"/);
    expect(match).not.toBeNull();
    const pattern = new RegExp(match![2], "m");

    const envRule = guard
      .split("\n")
      .find((line) => line.includes("grep -qE") && line.includes("BETTER_AUTH_SECRET"));
    expect(envRule).toBeDefined();
    const envMatch = envRule!.match(/grep -qE (['"])(.*?)\1 "\$f"/);
    expect(envMatch).not.toBeNull();
    const envPattern = new RegExp(envMatch![2], "m");
    expect(envPattern.test("const s = process.env.BETTER_AUTH_SECRET;")).toBe(true);

    for (const specifier of [
      "mongodb",
      "@/lib/db",
      "@/lib/auth",
      "@/lib/tokenCrypto",
      "@/lib/youtubeAccount",
      "@/lib/youtubeAccountServer",
      "../lib/db",
      "../lib/auth",
    ]) {
      expect(
        pattern.test(`import { thing } from "${specifier}";`),
        `guard pattern should reject client import of ${specifier}`,
      ).toBe(true);
    }
    for (const specifier of ["@/lib/tokenCrypto", "@/lib/youtubeAccount", "@/lib/youtubeAccountServer"]) {
      expect(
        pattern.test(`import "${specifier}";`),
        `guard pattern should reject side-effect client import of ${specifier}`,
      ).toBe(true);
      expect(
        pattern.test(`const m = require("${specifier}");`),
        `guard pattern should reject client require of ${specifier}`,
      ).toBe(true);
      expect(
        pattern.test(`const m = await import("${specifier}");`),
        `guard pattern should reject dynamic client import of ${specifier}`,
      ).toBe(true);
    }
    for (const specifier of [
      "../lib/db",
      "../lib/auth",
      "../lib/tokenCrypto",
      "../lib/youtubeAccount",
      "../lib/youtubeAccountServer",
    ]) {
      expect(
        pattern.test(`import x from "${specifier}";`),
        `guard pattern should reject relative client import of ${specifier}`,
      ).toBe(true);
      expect(
        pattern.test(`const m = await import("${specifier}");`),
        `guard pattern should reject dynamic relative client import of ${specifier}`,
      ).toBe(true);
    }
  });
});
