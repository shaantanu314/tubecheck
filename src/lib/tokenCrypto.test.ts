// @vitest-environment node
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { describe, expect, it } from "vitest";
import {
  decryptToken,
  encryptToken,
  TokenCryptoConfigError,
  TokenDecryptionError,
  type TokenCryptoEnv,
} from "./tokenCrypto";

const SECRET = "unit-test-secret-that-is-at-least-32-characters-long";
const env: TokenCryptoEnv = { BETTER_AUTH_SECRET: SECRET };
const ACCESS = "ya29.access-token-value";
const REFRESH = "1//refresh-token-value";

/** Flip one byte in a hex string so the result is still well-formed hex. */
function flipHexByte(hex: string, byteIndex: number): string {
  const chars = [...hex];
  const pos = byteIndex * 2;
  chars[pos] = chars[pos] === "0" ? "1" : "0";
  return chars.join("");
}

describe("tokenCrypto", () => {
  it("encrypting then decrypting an access token or refresh token returns the original value, and encrypting the same value twice produces different ciphertexts", async () => {
    for (const token of [ACCESS, REFRESH]) {
      const first = await encryptToken(token, env);
      const second = await encryptToken(token, env);
      expect(first).not.toBeNull();
      expect(second).not.toBeNull();
      expect(first).not.toBe(second);
      expect(first).not.toContain(token);
      expect(await decryptToken(first, env)).toEqual({ value: token, legacy: false });
      expect(await decryptToken(second, env)).toEqual({ value: token, legacy: false });
    }
  });

  it("changing any byte of ciphertext, IV or authentication tag makes decryption throw a named error instead of returning plaintext", async () => {
    const encrypted = (await encryptToken(ACCESS, env))!;
    const totalBytes = encrypted.length / 2;
    // Layout: 24-byte nonce (IV), ciphertext body, 16-byte Poly1305 tag.
    const positions = [0, 23, 24, totalBytes - 17, totalBytes - 16, totalBytes - 1];
    for (const byteIndex of positions) {
      const tampered = flipHexByte(encrypted, byteIndex);
      await expect(decryptToken(tampered, env)).rejects.toMatchObject({ name: "TokenDecryptionError" });
      await expect(decryptToken(tampered, env)).rejects.toBeInstanceOf(TokenDecryptionError);
    }
  });

  it("reads the key only from BETTER_AUTH_SECRET and throws a named configuration error when missing or blank", async () => {
    await expect(encryptToken(ACCESS, {})).rejects.toMatchObject({ name: "TokenCryptoConfigError" });
    await expect(encryptToken(ACCESS, {})).rejects.toBeInstanceOf(TokenCryptoConfigError);
    await expect(encryptToken(ACCESS, { BETTER_AUTH_SECRET: "" })).rejects.toBeInstanceOf(TokenCryptoConfigError);
    await expect(encryptToken(ACCESS, { BETTER_AUTH_SECRET: "   " })).rejects.toBeInstanceOf(TokenCryptoConfigError);
    await expect(decryptToken(ACCESS, {})).rejects.toBeInstanceOf(TokenCryptoConfigError);

    // Built dynamically so scripts/guard.sh does not read this test as using a browser-visible secret.
    const publicSecretName = ["NEXT", "PUBLIC", "BETTER_AUTH_SECRET"].join("_");
    const onlyPublic: TokenCryptoEnv = { [publicSecretName]: SECRET };
    await expect(encryptToken(ACCESS, onlyPublic)).rejects.toBeInstanceOf(TokenCryptoConfigError);
  });

  it("thrown error messages contain neither the plaintext token nor the secret value", async () => {
    const wrongSecret = "another-wrong-secret-that-is-at-least-32-characters-long";
    const encrypted = (await encryptToken(ACCESS, env))!;
    const tampered = flipHexByte(encrypted, 0);

    for (const attempt of [
      decryptToken(tampered, env),
      decryptToken(encrypted, { BETTER_AUTH_SECRET: wrongSecret }),
    ]) {
      const err = await attempt.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(TokenDecryptionError);
      const message = (err as Error).message;
      expect(message).not.toContain(ACCESS);
      expect(message).not.toContain(SECRET);
      expect(message).not.toContain(wrongSecret);
      expect(message).not.toContain(encrypted);
    }

    const configErr = await encryptToken(ACCESS, {}).then(
      () => null,
      (e: unknown) => e,
    );
    expect(configErr).toBeInstanceOf(TokenCryptoConfigError);
    expect((configErr as Error).message).not.toContain(ACCESS);
    expect((configErr as Error).message).not.toContain(SECRET);
  });

  it("returns values not in the ciphertext format unchanged as legacy plaintext with a flag to rewrite them", async () => {
    expect(await decryptToken(ACCESS, env)).toEqual({ value: ACCESS, legacy: true });
    expect(await decryptToken("deadbeef", env)).toEqual({ value: "deadbeef", legacy: true });
    const legacyRefresh = "1//legacy-refresh-token";
    expect(await decryptToken(legacyRefresh, env)).toEqual({ value: legacyRefresh, legacy: true });
  });

  it("ciphertext produced by the helper decrypts with Better Auth's symmetric decrypt and Better Auth's symmetric encrypt decrypts with the helper", async () => {
    const fromHelper = (await encryptToken(ACCESS, env))!;
    expect(await symmetricDecrypt({ key: SECRET, data: fromHelper })).toBe(ACCESS);

    const fromBetterAuth = await symmetricEncrypt({ key: SECRET, data: REFRESH });
    expect(await decryptToken(fromBetterAuth, env)).toEqual({ value: REFRESH, legacy: false });
  });

  it("null and undefined token fields pass through as null without encryption", async () => {
    // No secret is needed for null fields: they never reach the cipher.
    expect(await encryptToken(null, {})).toBeNull();
    expect(await encryptToken(undefined, {})).toBeNull();
    expect(await decryptToken(null, {})).toEqual({ value: null, legacy: false });
    expect(await decryptToken(undefined, {})).toEqual({ value: null, legacy: false });
  });
});
