import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ScanDiff } from "@/lib/rescan";
import { WhatChanged } from "./what-changed";

afterEach(cleanup);

const diff: ScanDiff = {
  sinceLabel: "28 Nov 2026",
  healthBefore: 44,
  healthAfter: 56,
  healthDelta: 12,
  improved: [{ videoId: "v1", title: "Top 10 facts", from: "high", to: "medium", scoreFrom: 72, scoreTo: 48 }],
  worsened: [{ videoId: "v2", title: "A calm one", from: "low", to: "high", scoreFrom: 5, scoreTo: 60 }],
  newUploads: [{ videoId: "v9", title: "Brand new" }],
  cleared: [{ signal: "titleTemplate", label: "Title template", before: 3, after: 0 }],
  appeared: [{ signal: "uploadBurst", label: "Upload burst", before: 0, after: 1 }],
  notCompared: [],
  fixedBySignal: { titleTemplate: 3 },
  headline: "+12 health since 28 Nov 2026: 3 titles moved off a shared template",
};

describe("<WhatChanged />", () => {
  it("shows the headline, the moved videos, new uploads and the signals that cleared or appeared", () => {
    render(<WhatChanged diff={diff} />);
    expect(screen.getByRole("heading", { name: "What changed" })).toBeInTheDocument();
    expect(screen.getByText("+12 health since 28 Nov 2026: 3 titles moved off a shared template")).toBeInTheDocument();
    expect(screen.getByText(/Health went from 44 to 56 out of 100/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Videos that got safer (1)" })).toBeInTheDocument();
    expect(screen.getByText("Top 10 facts")).toBeInTheDocument();
    expect(screen.getByText("High → Medium")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Videos that got riskier (1)" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "New uploads since then (1)" })).toBeInTheDocument();
    expect(screen.getByText("Brand new")).toBeInTheDocument();
    expect(screen.getByText(/was on 3 videos, now on none/)).toBeInTheDocument();
    expect(screen.getByText(/now on 1 video$/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing moved/)).not.toBeInTheDocument();
  });

  it("says so when nothing moved, and when captions were left out of this scan", () => {
    const calm: ScanDiff = {
      ...diff,
      healthDelta: 0,
      improved: [],
      worsened: [],
      newUploads: [],
      cleared: [],
      appeared: [],
      notCompared: ["Repeated script"],
      headline: "No change in health since 28 Nov 2026",
    };
    render(<WhatChanged diff={calm} checkHref="/check?channel=UCabc" />);
    expect(screen.getByText("Nothing moved between these two scans.")).toBeInTheDocument();
    expect(screen.getByText(/so Repeated script couldn't be compared/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Check again with those files" })).toHaveAttribute("href", "/check?channel=UCabc");
  });

  it("shows at most five videos per list and counts the rest", () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ videoId: `v${i}`, title: `Video ${i}`, from: "high" as const, to: "low" as const, scoreFrom: 70, scoreTo: 10 }));
    render(<WhatChanged diff={{ ...diff, improved: many }} />);
    expect(screen.getByRole("heading", { name: "Videos that got safer (7)" })).toBeInTheDocument();
    expect(screen.getByText("Video 4")).toBeInTheDocument();
    expect(screen.queryByText("Video 5")).not.toBeInTheDocument();
    expect(screen.getByText("and 2 more")).toBeInTheDocument();
  });
});
