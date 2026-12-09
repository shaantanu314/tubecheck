import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { result, uploads } from "@/test/reportFixture";
import { ReportView } from "./report-view";

afterEach(cleanup);

describe("ReportView coverage note and older videos", () => {
  it("shows what was scanned and marks older videos in the reviewer set", () => {
    const older = uploads.map((u, i) => (i === 0 ? { ...u, older: true } : u));
    render(
      <ReportView
        channelTitle="My Channel"
        uploads={older}
        result={result}
        coverage={{ total: 450, listed: 450, newest: 200, extra: 5 }}
      />,
    );
    expect(screen.getByText("Scanned the newest 200 of 450 videos, plus your 5 most viewed of all time.")).toBeInTheDocument();
    expect(screen.getAllByText("Older video").length).toBeGreaterThan(0);
  });

  it("shows no coverage note when every video was scanned", () => {
    render(<ReportView channelTitle="My Channel" uploads={uploads} result={result} coverage={{ total: 8, listed: 8, newest: 8, extra: 0 }} />);
    expect(screen.queryByText(/Scanned the newest/)).toBeNull();
    expect(screen.queryByText("Older video")).toBeNull();
  });
});
