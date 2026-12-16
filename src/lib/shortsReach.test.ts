import { describe, expect, it } from "vitest";
import { shortsReach, SHORTS_REACH_MIN_SHARE } from "./shortsReach";
import type { RiskResult, SignalBreakdown, SignalId, VideoRisk } from "./risk";
import type { Upload } from "./youtube";

const upload = (videoId: string, isShort: boolean): Upload => ({
  videoId,
  title: videoId,
  description: "",
  publishedAt: "2026-01-01T00:00:00Z",
  durationSec: isShort ? 30 : 600,
  viewCount: 1,
  thumbnailUrl: "",
  isShort,
});

function video(videoId: string, fired: SignalId[], score = 10): VideoRisk {
  const breakdown: SignalBreakdown[] = (["titleTemplate", "reusedMarkers", "thumbnailTemplate", "uploadBurst"] as SignalId[]).map((signal) => ({
    signal,
    label: signal,
    status: fired.includes(signal) ? "fired" : "clear",
    points: 0,
    maxPoints: 10,
  }));
  return { videoId, score, level: "low", reasons: [], breakdown, plan: { fixFirst: [], scoreAfter: score, levelAfter: "low" }, inReviewerSet: true, reviewerReasons: [] };
}

const resultOf = (videos: VideoRisk[]): RiskResult => ({ videos, summary: {} as RiskResult["summary"] });

describe("shortsReach", () => {
  it("shows no row when fewer than half of the uploads are Shorts", () => {
    const ups = [upload("s1", true), upload("l1", false), upload("l2", false)];
    expect(shortsReach(resultOf([video("s1", ["reusedMarkers"])]), ups)).toBeNull();
    expect(shortsReach(resultOf([]), [])).toBeNull();
  });

  it("applies the 50 % rule at exactly half", () => {
    expect(SHORTS_REACH_MIN_SHARE).toBe(0.5);
    const ups = [upload("s1", true), upload("l1", false)];
    expect(shortsReach(resultOf([video("s1", []), video("l1", [])]), ups)?.status).toBe("not-checked");
  });

  it("is Not checked when no reused or template signal fired on a Short", () => {
    const ups = [upload("s1", true), upload("s2", true)];
    const row = shortsReach(resultOf([video("s1", ["uploadBurst"]), video("s2", [])]), ups);
    expect(row).toMatchObject({ status: "not-checked", drivingVideoIds: [], href: "/policy#shorts-reach-h" });
    expect(row?.checkYourself).toEqual([
      "Did you add your own voice or commentary?",
      "Is the edit more than a trim, crop or filter?",
      "Is it a template applied in bulk?",
    ]);
  });

  it("is Risk found with the Shorts driving it, ignoring long-form videos", () => {
    const ups = [upload("s1", true), upload("s2", true), upload("s3", true), upload("s4", true), upload("s5", true), upload("l1", false)];
    const vids = [
      video("s1", ["reusedMarkers"], 30),
      video("s2", ["titleTemplate"], 50),
      video("s3", ["thumbnailTemplate"], 40),
      video("s4", ["reusedMarkers"], 20),
      video("s5", [], 90),
      video("l1", ["reusedMarkers"], 99),
    ];
    const row = shortsReach(resultOf(vids), ups);
    expect(row?.status).toBe("risk");
    expect(row?.drivingVideoIds).toEqual(["s2", "s3", "s1"]);
  });
});
