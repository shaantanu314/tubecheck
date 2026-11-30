import { NextResponse } from "next/server";
import { z } from "zod";
import { getChannelWithUploads, mongoChannelCache, type ChannelCache } from "@/lib/channel";
import { getDb } from "@/lib/db";
import { YouTubeError } from "@/lib/youtube";

const querySchema = z.object({ input: z.string().trim().min(1).max(200) });

async function openCache(): Promise<ChannelCache | undefined> {
  try {
    return mongoChannelCache(await getDb());
  } catch {
    return undefined; // DB not configured or unreachable: work without the cache.
  }
}

export async function GET(request: Request) {
  const parsed = querySchema.safeParse({
    input: new URL(request.url).searchParams.get("input") ?? "",
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter a channel URL, @handle or channel ID (up to 200 characters)." },
      { status: 400 },
    );
  }

  // Fail before touching the DB or the network if lookups aren't set up yet.
  if (!process.env.YOUTUBE_API_KEY) {
    return NextResponse.json({ error: "YouTube lookups are not configured yet" }, { status: 503 });
  }

  try {
    const result = await getChannelWithUploads(parsed.data.input, { cache: await openCache() });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof YouTubeError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
