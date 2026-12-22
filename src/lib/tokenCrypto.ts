import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";

/**
 * Server only. Authenticated encryption for OAuth tokens stored in MongoDB, using Better Auth's symmetric
 * cipher (XChaCha20-Poly1305 with a random nonce prepended) and the same server secret, so tokens written by
 * this helper and by Better Auth share one format. Never import this from a "use client" file.
 */

export type TokenCryptoEnv = Record<string, string | undefined>;

/** Named so callers can tell a misconfigured server apart from a corrupt or tampered stored token. */
export class TokenCryptoConfigError extends Error {
  constructor() {
    super("BETTER_AUTH_SECRET is not configured.");
    this.name = "TokenCryptoConfigError";
  }
}

export class TokenDecryptionError extends Error {
  constructor() {
    super("Stored token could not be decrypted.");
    this.name = "TokenDecryptionError";
  }
}

/**
 * Better Auth's string-key symmetric format is hex of nonce (24 bytes) || ciphertext || tag (16 bytes),
 * so a ciphertext is at least 40 bytes (80 hex chars). Anything else is legacy plaintext.
 */
const CIPHERTEXT_FORMAT = /^(?:[0-9a-f]{2}){40,}$/i;

export function isTokenCiphertext(value: string): boolean {
  return CIPHERTEXT_FORMAT.test(value);
}

function secretFromEnv(env: TokenCryptoEnv): string {
  const secret = env.BETTER_AUTH_SECRET;
  if (!secret || !secret.trim()) throw new TokenCryptoConfigError();
  return secret;
}

export async function encryptToken(
  token: string | null | undefined,
  env: TokenCryptoEnv = process.env,
): Promise<string | null> {
  if (token == null) return null;
  return symmetricEncrypt({ key: secretFromEnv(env), data: token });
}

export type DecryptedToken = {
  value: string | null;
  /** True when the stored value was legacy plaintext and the caller should rewrite it as ciphertext. */
  legacy: boolean;
};

export async function decryptToken(
  token: string | null | undefined,
  env: TokenCryptoEnv = process.env,
): Promise<DecryptedToken> {
  if (token == null) return { value: null, legacy: false };
  const secret = secretFromEnv(env);
  if (!isTokenCiphertext(token)) return { value: token, legacy: true };
  try {
    return { value: await symmetricDecrypt({ key: secret, data: token }), legacy: false };
  } catch {
    throw new TokenDecryptionError();
  }
}
