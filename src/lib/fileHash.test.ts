// @vitest-environment node
import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { Sha256, sha256File } from "./fileHash";

const ref = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

describe("Sha256 (incremental)", () => {
  it("matches the standard test vectors", () => {
    expect(new Sha256().update(new Uint8Array()).digestHex()).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(new Sha256().update(new TextEncoder().encode("abc")).digestHex()).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    const long = "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";
    expect(new Sha256().update(new TextEncoder().encode(long)).digestHex()).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
  });

  it("matches Node's crypto around the block and padding boundaries", () => {
    for (const n of [0, 1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129, 1000, 65537]) {
      const data = randomBytes(n);
      expect(new Sha256().update(data).digestHex(), `length ${n}`).toBe(ref(data));
    }
  });

  it("gives the same answer however the input is split", () => {
    const data = randomBytes(5000);
    for (const step of [1, 7, 63, 64, 65, 1000]) {
      const h = new Sha256();
      for (let i = 0; i < data.length; i += step) h.update(data.subarray(i, i + step));
      expect(h.digestHex(), `step ${step}`).toBe(ref(data));
    }
  });

  it("refuses to be used after it finishes", () => {
    const h = new Sha256();
    h.digestHex();
    expect(() => h.update(new Uint8Array(1))).toThrow();
    expect(() => h.digestHex()).toThrow();
  });
});

describe("sha256File", () => {
  const data = randomBytes(300_000);
  const file = new File([data], "clip.mp4", { type: "video/mp4" });

  it("uses crypto.subtle for small files and reports completion", async () => {
    const progress = vi.fn();
    expect(await sha256File(file, { onProgress: progress })).toBe(ref(data));
    expect(progress).toHaveBeenLastCalledWith(file.size, file.size);
  });

  it("hashes an empty file", async () => {
    expect(await sha256File(new File([], "empty.wav"))).toBe(ref(""));
  });

  it("streams big files in chunks with the same result and rising progress", async () => {
    const progress = vi.fn();
    const hex = await sha256File(file, { subtleMaxBytes: 0, chunkBytes: 100_000, onProgress: progress });
    expect(hex).toBe(ref(data));
    expect(progress.mock.calls.map((c) => c[0])).toEqual([100_000, 200_000, 300_000]);
  });

  it("can be cancelled between chunks", async () => {
    const ctrl = new AbortController();
    const p = sha256File(file, { subtleMaxBytes: 0, chunkBytes: 100_000, signal: ctrl.signal, onProgress: () => ctrl.abort() });
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
  });
});
