"use client";

import { useMemo, useState, type ComponentProps } from "react";
import { ActionItems } from "@/components/action-items";
import { SavedReport } from "@/components/saved-report";
import type { ActionItem } from "@/lib/actionItems";
import type { SavedScan } from "@/lib/scanTypes";

/** The channel page body: the action items panel above the saved report. Holds the items so the export stays current. */
export function ChannelWorkspace({
  scan,
  initialItems,
  looksFixed,
  focus,
}: {
  scan: SavedScan;
  initialItems: ActionItem[];
  looksFixed: string[];
  /** Narrows the report's video list to the videos behind one health metric. */
  focus?: ComponentProps<typeof SavedReport>["focus"];
}) {
  const [items, setItems] = useState(initialItems);
  const titles = useMemo(() => Object.fromEntries(scan.uploads.map((u) => [u.videoId, u.title])), [scan.uploads]);
  // Once the user changes an item (e.g. confirms it), it no longer needs the "looks fixed" prompt.
  const stillFlagged = looksFixed.filter((k) => items.find((i) => i.key === k)?.status === "todo");
  return (
    <>
      <ActionItems
        items={items}
        looksFixed={stillFlagged}
        videoTitles={titles}
        onChange={(saved) => setItems((prev) => prev.map((i) => (i.id === saved.id ? saved : i)))}
      />
      <SavedReport scan={scan} actionItems={items} focus={focus} />
    </>
  );
}
