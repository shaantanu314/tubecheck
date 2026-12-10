/**
 * Evidence behind each risk signal, and the plain-English text built from it.
 *
 * Pure TypeScript with no Node, DB or network imports, so it runs in the browser next to the scoring.
 * The text only uses data we really have (titles, descriptions, lengths, dates, caption metrics) and
 * quotes the creator's own videos; it never claims anything about what a video contains.
 */

export type VideoRef = { videoId: string; title: string };

export type Evidence =
  | {
      signal: "titleTemplate";
      /** The shared skeleton, e.g. "top # * you didnt know". */
      pattern: string;
      /** Videos on the channel with this pattern (including this one) and the channel's video count. */
      count: number;
      total: number;
      /** Up to 3 other videos with the same pattern. */
      examples: VideoRef[];
      /** Words in this title that sit outside the pattern (what makes it different). */
      distinct: string[];
    }
  | {
      signal: "descriptionBoilerplate";
      /** Distinct repeated lines in this description, and the most repeated (at most 3). */
      repeatedCount: number;
      repeated: { line: string; videos: number }[];
      /** Words in this description that were written for this video. */
      ownWords: number;
    }
  | {
      signal: "durationUniformity";
      durationSec: number;
      medianSec: number;
      minSec: number;
      maxSec: number;
      /** Tolerance around the median, as a whole percent (10 = within ±10%). */
      tolerancePct: number;
    }
  | {
      signal: "transcriptDuplicate";
      /** 0..1 */
      similarity: number;
      /** The most similar other video, when known. */
      neighbour: VideoRef | null;
    }
  | {
      signal: "lowNarration";
      wordsPerMinute: number;
      minutes: number;
      /** Median speaking rate of the channel's other captioned videos, when known. */
      channelMedianWpm: number | null;
      /** The rate below which narration counts as low. */
      targetWpm: number;
    }
  | {
      signal: "uploadBurst";
      /** Uploads inside the busiest 24 hours around this one, including this one. */
      count: number;
      /** Up to 4 other videos from that window, oldest first. */
      others: (VideoRef & { publishedAt: string })[];
      /** First and last upload of the window (ISO dates, YYYY-MM-DD). */
      from: string;
      to: string;
    }
  | {
      signal: "aiPersonaSensitive";
      /** Sensitive topics found in this video's title and description, with the first matching word or phrase. */
      topics: { topic: "health" | "finance" | "legal" | "politics"; term: string }[];
      /** Where we learned about the AI host: the creator's checkbox, or this video's own text. */
      aiHost: "checkbox" | "description";
      /** The marker found in this video's text, when there is one (e.g. "AI voice"). */
      marker: string | null;
      /** Videos on the channel that touch sensitive topics (including this one) and the channel's video count. */
      sensitiveVideos: number;
      total: number;
    }
  | {
      signal: "reusedMarkers";
      /** Distinct markers found in this video's title and description, with the text that matched. */
      markers: { kind: "compilation" | "music" | "credit"; phrase: string }[];
      /** True when the text also mentions commentary, a reaction or a review (the marker is then weighted lower). */
      commentary: boolean;
      /** Videos on the channel with at least one marker (including this one) and the channel's video count. */
      markedVideos: number;
      total: number;
    }
  | {
      signal: "shockTheme";
      /** Themes found in this video's title, with the first matching word or phrase of each. */
      themes: { theme: ShockThemeId; term: string }[];
      /** A death word next to a capitalised name: reads like a (possibly made-up) celebrity death. */
      celebrityDeath: boolean;
      /** Videos on the channel whose titles use these themes (including this one) and the channel's video count. */
      themedVideos: number;
      total: number;
    }
  | {
      signal: "thumbnailTemplate";
      /** Share (0..1) of the channel's other hashed thumbnails that look like this one. */
      share: number;
      /** How many of them, and how many thumbnails were compared (including this one). */
      matches: number;
      hashed: number;
      /** The 3 most similar thumbnails, most similar first. `alike` is 0..1. */
      closest: { videoId: string; title: string; thumbnailUrl: string; alike: number }[];
    };

export type ShockThemeId = "death" | "disaster" | "violence" | "animal" | "framing";

export const SHOCK_THEME_LABEL: Record<ShockThemeId, string> = {
  death: "death or loss",
  disaster: "disaster",
  violence: "violence",
  animal: "animals in distress",
  framing: "shock framing",
};

// ---------------------------------------------------------------------------
// Small formatters
// ---------------------------------------------------------------------------

const pct = (x: number) => Math.round(x * 100);

/** "12:04" or "1:02:03". */
export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** A title (or line) on one line, shortened, in curly quotes. */
export function quote(text: string, max = 70): string {
  const t = text.replace(/\s+/g, " ").trim();
  return `“${t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t}”`;
}

/** "A", "A and B", "A, B and C". */
export function joinList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The skeleton in readable form: "top # * you didnt know" -> "top [number] […] you didnt know". */
export function readablePattern(pattern: string): string {
  return pattern
    .split(" ")
    .map((w) => (w === "#" ? "[number]" : w === "*" ? "[…]" : w))
    .join(" ");
}

// ---------------------------------------------------------------------------
// Messages and fixes
// ---------------------------------------------------------------------------

export function messageFor(e: Evidence): string {
  switch (e.signal) {
    case "titleTemplate": {
      const more = e.count - 1 - e.examples.length;
      const lead =
        e.count * 2 > e.total
          ? `Most of your channel (${e.count} of ${e.total} videos) is titled with one pattern`
          : `${e.count} of your ${e.total} videos are titled with the same pattern`;
      const others = e.examples.length
        ? ` Others like it: ${joinList(e.examples.map((x) => quote(x.title)))}${more > 0 ? ` and ${more} more` : ""}.`
        : "";
      return `${lead}: ${quote(readablePattern(e.pattern))}.${others}`;
    }
    case "descriptionBoilerplate": {
      const top = e.repeated[0];
      const own =
        e.ownWords === 0
          ? "none of it is written for this video"
          : `only ${plural(e.ownWords, "word")} in it ${e.ownWords === 1 ? "is" : "are"} written for this video`;
      if (!top) return `This description is almost entirely text from other videos; ${own}.`;
      const where = top.videos === 1 ? "one other video" : `${top.videos} other videos`;
      const what =
        e.repeatedCount === 1
          ? `One block repeats across the channel: ${quote(top.line, 90)} (also in ${where})`
          : `${e.repeatedCount} lines repeat across the channel, such as ${quote(top.line, 90)} (also in ${where})`;
      return `${what}, and ${own}.`;
    }
    case "durationUniformity":
      return `This video runs ${formatDuration(e.durationSec)}, within ${e.tolerancePct}% of the channel's median of ${formatDuration(
        e.medianSec,
      )}, and your videos only range from ${formatDuration(e.minSec)} to ${formatDuration(e.maxSec)}.`;
    case "transcriptDuplicate": {
      const how =
        e.similarity >= 0.9 ? "is almost word for word the same as" : e.similarity >= 0.7 ? "overlaps heavily with" : "shares a lot of wording with";
      const to = e.neighbour ? quote(e.neighbour.title) : "another video's";
      return `Its transcript ${how} ${to} (${pct(e.similarity)}% similar).`;
    }
    case "lowNarration": {
      const rest = e.channelMedianWpm !== null ? `; the median for your other captioned videos is about ${Math.round(e.channelMedianWpm)}` : "";
      return `Only about ${Math.round(e.wordsPerMinute)} spoken words per minute across ${Math.round(e.minutes)} minutes${rest}.`;
    }
    case "uploadBurst": {
      const span = e.from === e.to ? `on ${e.from}` : `between ${e.from} and ${e.to}`;
      const named = e.others.slice(0, 3).map((x) => quote(x.title));
      return `This was one of ${e.count} videos uploaded within 24 hours (${span})${named.length ? `, along with ${joinList(named)}` : ""}.`;
    }
    case "thumbnailTemplate": {
      const named = e.closest.slice(0, 2).map((c) => `${quote(c.title)} (${Math.round(c.alike * 100)}% alike)`);
      return `This thumbnail looks like ${e.matches} of your ${e.hashed - 1} other thumbnails (${Math.round(e.share * 100)}%)${named.length ? `, for example ${joinList(named)}` : ""}.`;
    }
    case "aiPersonaSensitive": {
      const topics = joinList(e.topics.map((t) => `${t.topic} (${quote(t.term, 30)})`));
      const host = e.aiHost === "checkbox" ? "you told us your videos use an AI voice, avatar or host" : `its text mentions ${quote(e.marker ?? "an AI host", 30)}`;
      return `This video touches ${topics}, and ${host}. ${e.sensitiveVideos} of your ${e.total} videos are on sensitive topics.`;
    }
    case "shockTheme": {
      const themes = joinList(e.themes.map((t) => `${SHOCK_THEME_LABEL[t.theme]} (${quote(t.term, 30)})`));
      const celeb = e.celebrityDeath ? "This title reads like a celebrity death; realistic fake deaths and disasters are explicitly not allowed. " : "";
      return `${celeb}Its title uses ${themes}, and ${e.themedVideos} of your ${e.total} videos do the same, so the theme repeats across the channel. This is a title-level hint, not a judgment of the video.`;
    }
    case "reusedMarkers": {
      const found = joinList(e.markers.map((m) => quote(m.phrase, 40)));
      const share = `${e.markedVideos} of your ${e.total} videos use wording like this.`;
      const note = e.commentary ? " It also mentions commentary or a reaction, so this counts for less." : "";
      return `Its title or description says ${found}, wording that is common on compilations and re-uploads. ${share}${note} This is a hint from the text, not a judgment of the video.`;
    }
  }
}

/** A fix written for this video, using the evidence. Falls back to a general fix only where there is nothing specific. */
export function fixFor(e: Evidence): string {
  switch (e.signal) {
    case "titleTemplate": {
      const others = Math.max(1, e.count - 1);
      return e.distinct.length > 0
        ? `Only ${quote(e.distinct.slice(0, 3).join(" "), 40)} sets this title apart from the ${plural(others, "other")}. Lead with what is specific to this video, such as the result, question or story it covers, instead of the shared pattern.`
        : "Rewrite the title so it describes this episode, not the series template.";
    }
    case "descriptionBoilerplate": {
      const top = e.repeated[0];
      const more = e.repeatedCount > 1 ? ` and the other ${plural(e.repeatedCount - 1, "repeated line")}` : "";
      const own = e.ownWords === 0 ? "it has no original text today" : `only ${plural(e.ownWords, "word")} are original today`;
      return top
        ? `Open the description with 2–3 sentences written for this video (${own}), and move ${quote(top.line, 60)}${more} below them.`
        : "Add a few original sentences about what is in this video and move the repeated links lower down.";
    }
    case "durationUniformity":
      return `Let this video run as long as its content needs. If you have been trimming or padding to land near ${formatDuration(
        e.medianSec,
      )}, stop; your range today is only ${formatDuration(e.minSec)} to ${formatDuration(e.maxSec)}.`;
    case "transcriptDuplicate":
      return e.neighbour
        ? `Record fresh commentary for this video, or merge it with ${quote(e.neighbour.title)}, whose script it overlaps most.`
        : "Record fresh commentary for this video, or merge it with the video it duplicates.";
    case "lowNarration":
      return `At about ${Math.round(e.wordsPerMinute)} words per minute there is little spoken context for a reviewer to judge. Add commentary that explains, reacts to or teaches something; aim for at least ${e.targetWpm} words per minute.`;
    case "uploadBurst": {
      const first = e.others[0];
      return first
        ? `Spread these out: hold back the weakest of the ${e.count} (for example ${quote(first.title)}) and release them on other days, or unlist filler instead of publishing it in bulk.`
        : "Spread uploads out, and unlist or remove low-effort filler instead of publishing it in bulk.";
    }
    case "thumbnailTemplate":
      return "Vary the layout, background and subject from video to video. A consistent brand element is fine (YouTube allows the same intro or outro if the bulk differs), but most of the picture should change.";
    case "aiPersonaSensitive":
      return "YouTube does not monetize AI personas that give advice on health, money, law or politics. Have a real, named person present or review the advice, and cite your sources on screen and in the description.";
    case "shockTheme":
      return `Give each video a story arc with context and a payoff, label fiction as fiction, and stop repeating the same shock format across the channel.${e.celebrityDeath ? " Never present a made-up death or disaster as real." : ""}`;
    case "reusedMarkers":
      return "YouTube allows other people's clips only when you add something: commentary or critique over them, you on screen, or your own narration and story. A credit line, \"fair use\" note or \"no copyright infringement intended\" does not make reused content allowed. Add that original layer, or take the video down.";
  }
}

/** Plain-text lines that show the evidence behind a reason (for "See examples" in the report and the export). */
export function evidenceLines(e: Evidence): string[] {
  switch (e.signal) {
    case "titleTemplate":
      return [
        `Pattern: ${quote(readablePattern(e.pattern))} (${e.count} of ${e.total} videos)`,
        ...(e.distinct.length ? [`What sets this title apart: ${quote(e.distinct.join(" "), 60)}`] : []),
        ...e.examples.map((x) => `Same pattern: ${quote(x.title)}`),
      ];
    case "descriptionBoilerplate":
      return [
        ...e.repeated.map((r) => `Repeated line: ${quote(r.line, 120)} (also in ${plural(r.videos, "other video")})`),
        `Original words in this description: ${e.ownWords}`,
      ];
    case "durationUniformity":
      return [
        `This video: ${formatDuration(e.durationSec)}; median: ${formatDuration(e.medianSec)}`,
        `Shortest: ${formatDuration(e.minSec)}; longest: ${formatDuration(e.maxSec)}`,
      ];
    case "transcriptDuplicate":
      return [`Most similar video: ${e.neighbour ? quote(e.neighbour.title) : "not identified"} (${pct(e.similarity)}% similar)`];
    case "lowNarration":
      return [
        `Speaking rate: about ${Math.round(e.wordsPerMinute)} words per minute over ${Math.round(e.minutes)} minutes`,
        ...(e.channelMedianWpm !== null ? [`Median of your other captioned videos: about ${Math.round(e.channelMedianWpm)} words per minute`] : []),
      ];
    case "uploadBurst":
      return [
        `${e.count} uploads between ${e.from} and ${e.to}`,
        ...e.others.map((x) => `${x.publishedAt.slice(0, 10)}: ${quote(x.title)}`),
      ];
    case "thumbnailTemplate":
      return [
        `${e.matches} of ${e.hashed - 1} other thumbnails look like this one`,
        ...e.closest.map((c) => `${Math.round(c.alike * 100)}% alike: ${quote(c.title)}`),
      ];
    case "aiPersonaSensitive":
      return [
        ...e.topics.map((t) => `Sensitive topic: ${t.topic} (matched ${quote(t.term, 30)})`),
        e.aiHost === "checkbox" ? "AI host: you said your videos use one" : `AI host: found ${quote(e.marker ?? "", 30)} in this video's text`,
        `${e.sensitiveVideos} of ${e.total} videos touch sensitive topics`,
      ];
    case "shockTheme":
      return [
        ...e.themes.map((t) => `Title theme: ${SHOCK_THEME_LABEL[t.theme]} (matched ${quote(t.term, 30)})`),
        ...(e.celebrityDeath ? ["Reads like a celebrity death (death word next to a name)"] : []),
        `${e.themedVideos} of ${e.total} videos have titles like this`,
      ];
    case "reusedMarkers":
      return [
        ...e.markers.map((m) => `Found ${quote(m.phrase, 40)} (${m.kind === "credit" ? "source-credit or disclaimer wording" : m.kind === "music" ? "music-collection wording" : "compilation wording"})`),
        ...(e.commentary ? ["Also mentions commentary, a reaction or a review"] : []),
        `${e.markedVideos} of ${e.total} videos have markers like these`,
      ];
  }
}
