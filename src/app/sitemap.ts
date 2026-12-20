import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/siteUrl";

/** Public, indexable pages only. /api and /dashboard are private. */
export const PUBLIC_PATHS = ["/", "/check", "/label-check", "/will-it-get-an-ai-label", "/policy", "/privacy", "/example", "/pricing"] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  return PUBLIC_PATHS.map((p) => ({ url: p === "/" ? base : `${base}${p}` }));
}
