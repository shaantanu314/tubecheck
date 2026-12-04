/**
 * Only same-site paths are allowed as a post-sign-in destination (no open redirect). Pure: safe in the browser.
 *
 * Browsers strip ASCII tabs and newlines inside a URL, so "/\t/evil.example" would become "//evil.example" (another
 * site). Anything with a control character or whitespace is refused, and the rest is resolved against a dummy origin:
 * it must stay on that origin and is returned as path + query + hash.
 */
const PLACEHOLDER = "http://x.invalid";

export function safeNextPath(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return fallback;
  if (/[\u0000-\u001f\u007f\s]/.test(next)) return fallback;
  // Percent-encoded controls, slashes and backslashes are never part of a real destination here, and some stacks decode them.
  if (/%(?:0[0-9a-f]|1[0-9a-f]|7f|2f|5c)/i.test(next)) return fallback;
  try {
    const u = new URL(next, PLACEHOLDER);
    if (u.origin !== PLACEHOLDER) return fallback;
    const path = u.pathname + u.search + u.hash;
    // A resolved path that starts with "//" would be read as another site, so refuse it too.
    return path.startsWith("//") ? fallback : path;
  } catch {
    return fallback;
  }
}
