import { ObjectId, type Db } from "mongodb";
import { QuotaExhaustedError, type QuotaLedger } from "./quota";
import { decryptToken, encryptToken, TokenDecryptionError, type TokenCryptoEnv } from "./tokenCrypto";
import { YT_SCOPES } from "./youtubeScopes";

/**
 * Server only. A user's connected YouTube account: the Google tokens Better Auth stored when they linked Google
 * with the extra YouTube scopes, the channels that account owns, and the clean-up when they disconnect.
 *
 * Tokens never leave the server: nothing here is returned to the browser except channel ids and titles.
 * Every query filters on the signed-in user's id, so one user can never use or see another user's connection.
 */

export type YtErrorCode = "not_connected" | "scope_missing" | "token_revoked" | "not_owner" | "no_channel" | "quota_exhausted" | "upstream";

const STATUS: Record<YtErrorCode, number> = {
  not_connected: 409,
  scope_missing: 403,
  token_revoked: 401,
  not_owner: 403,
  no_channel: 404,
  quota_exhausted: 429,
  upstream: 502,
};

const MESSAGE: Record<Exclude<YtErrorCode, "quota_exhausted">, string> = {
  not_connected: "Connect your YouTube account first.",
  scope_missing: "YouTube access wasn't granted. Connect again and allow both YouTube permissions.",
  token_revoked: "YouTube access has expired or was revoked. Connect again.",
  not_owner: "That channel isn't owned by the Google account you connected.",
  no_channel: "That Google account has no YouTube channel. Connect the account that owns your channel.",
  upstream: "YouTube didn't respond properly. Please try again in a moment.",
};

export class YtConnectError extends Error {
  readonly code: YtErrorCode;
  readonly status: number;
  readonly retryAt?: Date;
  constructor(code: YtErrorCode, message?: string, retryAt?: Date) {
    super(message ?? MESSAGE[code as Exclude<YtErrorCode, "quota_exhausted">]);
    this.name = "YtConnectError";
    this.code = code;
    this.status = STATUS[code];
    this.retryAt = retryAt;
  }
}

export type OwnedChannel = { channelId: string; title: string };
export type Connection = { channels: OwnedChannel[]; connectedAt: string };

/** What Better Auth keeps for a user's Google account (collection `account`). */
export type GoogleTokens = {
  /** Which `account` row these tokens came from (its _id as a hex string), so a refresh updates that row. */
  rowId: string;
  accessToken: string | null;
  refreshToken: string | null;
  accessTokenExpiresAt: Date | null;
  /** Granted scopes, as Better Auth stores them (comma or space separated). */
  scope: string | null;
  /** When the row last changed (newest wins when a user has several Google rows). */
  updatedAt?: Date | null;
};

export type TokenStore = {
  /** The user's Google account row to use for YouTube: the newest one that holds both YouTube scopes (see chooseGoogleRow). */
  get(userId: string): Promise<GoogleTokens | null>;
  /** Every Google row of the user that holds any YouTube scope (what disconnect must revoke and clear). */
  allWithYoutube(userId: string): Promise<GoogleTokens[]>;
  /** Decodable YouTube-scoped rows only, so disconnect can still revoke readable tokens when another row is corrupt. */
  allWithYoutubeReadable?(userId: string): Promise<GoogleTokens[]>;
  saveAccess(userId: string, rowId: string, accessToken: string, expiresAt: Date): Promise<void>;
  /** Removes the tokens and scopes of every Google row that holds a YouTube scope. The rows stay, so sign-in keeps working. */
  clear(userId: string): Promise<void>;
};

export type ConnectionStore = {
  get(userId: string): Promise<Connection | null>;
  set(userId: string, channels: OwnedChannel[]): Promise<void>;
  delete(userId: string): Promise<void>;
};

export type CaptionCache = { deleteForUser(userId: string): Promise<void> };

type AccountDoc = {
  _id: ObjectId;
  userId: ObjectId | string;
  providerId: string;
  accessToken?: string | null;
  refreshToken?: string | null;
  idToken?: string | null;
  accessTokenExpiresAt?: Date | null;
  refreshTokenExpiresAt?: Date | null;
  scope?: string | null;
  updatedAt?: Date | null;
  createdAt?: Date | null;
};
type ConnectionDoc = { userId: string; channels: OwnedChannel[]; connectedAt: Date };

const scopeList = (scope: string | null | undefined) => (scope ?? "").split(/[,\s]+/).filter(Boolean);
const holdsAny = (scope: string | null | undefined) => {
  const have = new Set(scopeList(scope));
  return YT_SCOPES.some((s) => have.has(s));
};

/**
 * A user can have several Google rows (the sign-in account, plus the channel owner's account when it differs).
 * Pick the one to use for YouTube: both YouTube scopes first, then any YouTube scope, then newest.
 */
export function chooseGoogleRow<T extends { scope: string | null; updatedAt?: Date | null }>(rows: readonly T[]): T | null {
  const rank = (r: T) => (hasAllScopes(r.scope) ? 2 : holdsAny(r.scope) ? 1 : 0);
  const time = (r: T) => r.updatedAt?.getTime() ?? 0;
  return [...rows].sort((a, b) => rank(b) - rank(a) || time(b) - time(a))[0] ?? null;
}

/**
 * Better Auth's Mongo adapter stores `account.userId` as an ObjectId, while the session gives the id as a hex
 * string. Match both so the lookup finds the row whichever way it was written.
 */
export function accountUserFilter(userId: string): { userId: string | { $in: (ObjectId | string)[] } } {
  return /^[a-f0-9]{24}$/i.test(userId) ? { userId: { $in: [new ObjectId(userId), userId] } } : { userId };
}

const TOKEN_FIELDS = ["accessToken", "refreshToken", "idToken"] as const;

export function mongoTokenStore(db: Db, env: TokenCryptoEnv = process.env): TokenStore {
  const col = db.collection<AccountDoc>("account");

  /** Decrypt the row's token fields, keeping readable fields even when another is corrupt, and collect legacy rewrites. */
  const decryptRow = async (a: AccountDoc) => {
    const values: Record<(typeof TOKEN_FIELDS)[number], string | null> = { accessToken: null, refreshToken: null, idToken: null };
    const legacy: Partial<AccountDoc> = {};
    let corrupt = false;
    for (const field of TOKEN_FIELDS) {
      const raw = a[field];
      if (raw == null) continue;
      if (typeof raw !== "string") {
        corrupt = true;
        continue;
      }
      let out: Awaited<ReturnType<typeof decryptToken>>;
      try {
        out = await decryptToken(raw, env);
      } catch (e) {
        if (e instanceof TokenDecryptionError) {
          corrupt = true;
          continue;
        }
        throw e;
      }
      values[field] = out.value;
      if (out.legacy) legacy[field] = (await encryptToken(out.value, env))!;
    }
    const tokens: GoogleTokens = {
      rowId: a._id.toHexString(),
      accessToken: values.accessToken,
      refreshToken: values.refreshToken,
      accessTokenExpiresAt: a.accessTokenExpiresAt ?? null,
      scope: a.scope ?? null,
      updatedAt: a.updatedAt ?? a.createdAt ?? null,
    };
    return { tokens, legacy, corrupt };
  };

  const googleRows = async (userId: string) => {
    const docs = await col.find({ ...accountUserFilter(userId), providerId: "google" }).toArray();
    const rows: GoogleTokens[] = [];
    let corrupt = false;
    for (const a of docs) {
      const { tokens, legacy, corrupt: rowCorrupt } = await decryptRow(a);
      // Only a corrupt row this store acts on (YouTube-scoped) blocks the read; a corrupt sign-in row is
      // ignored and can be healed by disconnect + reconnect.
      if (rowCorrupt && holdsAny(tokens.scope)) corrupt = true;
      if (Object.keys(legacy).length > 0) {
        // User-filtered, so a read can only rewrite the signed-in user's own row. `updatedAt` is left alone
        // so converting storage format never changes which row newest-wins chooses.
        await col.updateOne({ _id: a._id, ...accountUserFilter(userId), providerId: "google" }, { $set: legacy });
      }
      rows.push(tokens);
    }
    return { rows, corrupt };
  };
  const readableYoutubeRows = async (userId: string) => (await googleRows(userId)).rows.filter((r) => holdsAny(r.scope));

  return {
    async get(userId) {
      const { rows, corrupt } = await googleRows(userId);
      if (corrupt) throw new TokenDecryptionError();
      return chooseGoogleRow(rows);
    },
    async allWithYoutube(userId) {
      const { rows, corrupt } = await googleRows(userId);
      if (corrupt) throw new TokenDecryptionError();
      return rows.filter((r) => holdsAny(r.scope));
    },
    allWithYoutubeReadable: readableYoutubeRows,
    async saveAccess(userId, rowId, accessToken, expiresAt) {
      if (!/^[a-f0-9]{24}$/i.test(rowId)) return;
      // Filtered on the user as well, so a row id can never be used to touch another user's account.
      await col.updateOne(
        { _id: new ObjectId(rowId), ...accountUserFilter(userId), providerId: "google" },
        { $set: { accessToken: await encryptToken(accessToken, env), accessTokenExpiresAt: expiresAt, updatedAt: new Date() } },
      );
    },
    async clear(userId) {
      // Filter raw rows by scope without decrypting: a corrupt token must not stop the clean-up.
      const docs = await col.find({ ...accountUserFilter(userId), providerId: "google" }).toArray();
      const ids = docs.filter((r) => holdsAny(r.scope)).map((r) => r._id);
      if (ids.length === 0) return;
      await col.updateMany(
        { _id: { $in: ids }, ...accountUserFilter(userId), providerId: "google" },
        {
          $set: {
            accessToken: null,
            refreshToken: null,
            idToken: null,
            accessTokenExpiresAt: null,
            refreshTokenExpiresAt: null,
            scope: null,
            updatedAt: new Date(),
          },
        },
      );
    },
  };
}

export function mongoConnectionStore(db: Db): ConnectionStore {
  const col = db.collection<ConnectionDoc>("youtube_connections");
  return {
    async get(userId) {
      const d = await col.findOne({ userId });
      return d ? { channels: d.channels, connectedAt: d.connectedAt.toISOString() } : null;
    },
    async set(userId, channels) {
      await col.updateOne({ userId }, { $set: { channels, connectedAt: new Date() } }, { upsert: true });
    },
    async delete(userId) {
      await col.deleteMany({ userId });
    },
  };
}

/**
 * Data fetched from the user's YouTube account and cached per user (transcripts, and the watch time from YouTube
 * Analytics) is removed on disconnect.
 */
export function mongoCaptionCache(db: Db): CaptionCache {
  const cols = [db.collection("caption_cache"), db.collection("analytics_cache")];
  return {
    async deleteForUser(userId) {
      await Promise.all(cols.map((c) => c.deleteMany({ userId })));
    },
  };
}

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels";
/** Refresh a little early so a token never expires mid-request. */
const EXPIRY_SLACK_MS = 60_000;

export const grantedScopes = (scope: string | null): Set<string> => new Set((scope ?? "").split(/[,\s]+/).filter(Boolean));
export const hasAllScopes = (scope: string | null): boolean => {
  const have = grantedScopes(scope);
  return YT_SCOPES.every((s) => have.has(s));
};

export type YoutubeAccount = {
  /** The current connection (what the dashboard shows), or null. */
  status(userId: string): Promise<Connection | null>;
  /** After Google linking: checks the scopes, lists the channels this account owns and stores them. */
  complete(userId: string): Promise<Connection>;
  /** A valid access token for owner API calls (refreshing it when needed). Throws YtConnectError. */
  accessToken(userId: string): Promise<string>;
  /** Throws `not_connected` / `not_owner` unless this user's connected account owns `channelId`. */
  assertOwns(userId: string, channelId: string): Promise<void>;
  /** Revokes the Google token and deletes tokens, the stored channels and cached captions. Safe to repeat. */
  disconnect(userId: string): Promise<void>;
};

export function createYoutubeAccount(deps: {
  tokens: TokenStore;
  connections: ConnectionStore;
  captions: CaptionCache;
  quota: QuotaLedger;
  fetch?: typeof fetch;
  clientId?: string;
  clientSecret?: string;
  now?: () => number;
}): YoutubeAccount {
  const f = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;

  async function refresh(userId: string, t: GoogleTokens): Promise<string> {
    const clientId = deps.clientId ?? process.env.GOOGLE_CLIENT_ID;
    const clientSecret = deps.clientSecret ?? process.env.GOOGLE_CLIENT_SECRET;
    if (!t.refreshToken || !clientId || !clientSecret) throw new YtConnectError("token_revoked");
    let res: Response;
    try {
      res = await f(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: t.refreshToken,
          client_id: clientId,
          client_secret: clientSecret,
        }),
      });
    } catch {
      throw new YtConnectError("upstream");
    }
    if (res.status === 400 || res.status === 401) throw new YtConnectError("token_revoked"); // invalid_grant: revoked/expired
    if (!res.ok) throw new YtConnectError("upstream");
    const body = (await res.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown } | null;
    if (typeof body?.access_token !== "string") throw new YtConnectError("upstream");
    const seconds = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : 3600;
    await deps.tokens.saveAccess(userId, t.rowId, body.access_token, new Date(now() + seconds * 1000));
    return body.access_token;
  }

  async function accessToken(userId: string): Promise<string> {
    const t = await deps.tokens.get(userId).catch((e: unknown) => {
      // An unreadable stored token means the user must reconnect; never surface it as a 500 or treat it as valid.
      if (e instanceof TokenDecryptionError) throw new YtConnectError("token_revoked");
      throw e;
    });
    if (!t || (!t.accessToken && !t.refreshToken)) throw new YtConnectError("not_connected");
    if (!hasAllScopes(t.scope)) throw new YtConnectError("scope_missing");
    const fresh = t.accessToken && (!t.accessTokenExpiresAt || t.accessTokenExpiresAt.getTime() - EXPIRY_SLACK_MS > now());
    return fresh ? t.accessToken! : refresh(userId, t);
  }

  return {
    status: (userId) => deps.connections.get(userId),

    async complete(userId) {
      const token = await accessToken(userId);
      try {
        await deps.quota.reserve(1); // channels.list costs 1 unit
      } catch (err) {
        if (err instanceof QuotaExhaustedError) throw new YtConnectError("quota_exhausted", err.message, err.retryAt);
        throw err;
      }
      let res: Response;
      try {
        res = await f(`${CHANNELS_URL}?part=snippet&mine=true&maxResults=50`, { headers: { Authorization: `Bearer ${token}` } });
      } catch {
        throw new YtConnectError("upstream");
      }
      if (res.status === 401) throw new YtConnectError("token_revoked");
      if (res.status === 403) throw new YtConnectError("scope_missing");
      if (!res.ok) throw new YtConnectError("upstream");
      const body = (await res.json().catch(() => null)) as { items?: { id?: unknown; snippet?: { title?: unknown } }[] } | null;
      const channels: OwnedChannel[] = (body?.items ?? [])
        .filter((i) => typeof i.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(i.id))
        .map((i) => ({ channelId: i.id as string, title: typeof i.snippet?.title === "string" ? i.snippet.title.slice(0, 200) : "Channel" }));
      if (channels.length === 0) throw new YtConnectError("no_channel");
      await deps.connections.set(userId, channels);
      return (await deps.connections.get(userId))!;
    },

    accessToken,

    async assertOwns(userId, channelId) {
      const c = await deps.connections.get(userId);
      if (!c) throw new YtConnectError("not_connected");
      if (!c.channels.some((x) => x.channelId === channelId)) throw new YtConnectError("not_owner");
    },

    async disconnect(userId) {
      // Revoke every decodable YouTube row; clear() below still nulls any corrupt row without decrypting it.
      const rows = deps.tokens.allWithYoutubeReadable
        ? await deps.tokens.allWithYoutubeReadable(userId)
        : await deps.tokens.allWithYoutube(userId);
      // Revoke at Google every row of this user that holds YouTube access (best effort), then delete everything.
      for (const t of rows) {
        const token = t.refreshToken ?? t.accessToken;
        if (!token) continue;
        try {
          await f(REVOKE_URL, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ token }),
          });
        } catch {
          // Revoking is best effort: the tokens are deleted below either way.
        }
      }
      await deps.connections.delete(userId);
      await deps.captions.deleteForUser(userId);
      await deps.tokens.clear(userId);
    },
  };
}
