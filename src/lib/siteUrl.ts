/** Public origin for sitemap, canonical and JSON-LD. Same fallback as `metadataBase` in the root layout. */
export const DEFAULT_SITE_URL = "https://tubecheck-beryl.vercel.app";

export function siteUrl(env: Record<string, string | undefined> = process.env): string {
  const v = env.BETTER_AUTH_URL?.trim();
  if (!v) return DEFAULT_SITE_URL;
  return (/^https?:\/\//.test(v) ? v : `https://${v}`).replace(/\/+$/, "");
}
