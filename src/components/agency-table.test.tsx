import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChannelRow } from "@/lib/scanTypes";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { AgencyTable } from "./agency-table";
import { WeeklySummary } from "./weekly-summary";

afterEach(cleanup);

function row(id: string, title: string, scores: number[], openItems: number): ChannelRow {
  const levelOf = (s: number) => (s >= 55 ? ("high" as const) : s >= 30 ? ("medium" as const) : ("low" as const));
  const points = scores.map((score, i) => ({ at: `2026-12-${String(10 + i).padStart(2, "0")}T10:00:00.000Z`, score, level: levelOf(score) }));
  const last = points[points.length - 1];
  return { channelId: id, title, lastScore: last.score, lastLevel: last.level, lastScannedAt: last.at, scanCount: scores.length, history: scores, points, openItems };
}
const rows = [row("UCa", "Alpha", [30, 52], 3), row("UCb", "Bravo", [70, 62], 0), row("UCc", "Charlie", [20], 1)];
const names = () => screen.getAllByRole("rowheader").map((h) => h.textContent);

describe("<AgencyTable />", () => {
  it("shows every channel with level, change, open items, last scan and a Re-scan action", () => {
    render(<AgencyTable rows={rows} />);
    const alpha = screen.getByRole("row", { name: /Alpha/ });
    expect(within(alpha).getByText("Medium risk")).toBeInTheDocument();
    expect(within(alpha).getByText("+22 (worse)")).toBeInTheDocument();
    expect(within(alpha).getByText("3")).toBeInTheDocument();
    expect(within(alpha).getByText("11 Dec 2026")).toBeInTheDocument();
    expect(within(alpha).getByRole("button", { name: "Re-scan Alpha" })).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: /Bravo/ })).getByText("−8 (better)")).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: /Charlie/ })).getByText("First scan")).toBeInTheDocument();
  });

  it("starts with the riskiest channel and re-sorts on request", () => {
    render(<AgencyTable rows={rows} />);
    expect(names()).toEqual(["Bravo", "Alpha", "Charlie"]);
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "items" } });
    expect(names()).toEqual(["Alpha", "Charlie", "Bravo"]);
  });

  it("filters by level and says so when nothing matches", () => {
    render(<AgencyTable rows={rows.slice(0, 2)} />);
    fireEvent.change(screen.getByLabelText("Risk level"), { target: { value: "high" } });
    expect(names()).toEqual(["Bravo"]);
    fireEvent.change(screen.getByLabelText("Risk level"), { target: { value: "low" } });
    expect(screen.queryAllByRole("rowheader")).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveTextContent("No channel has this risk level");
  });

  it("re-scans one channel without leaving the table", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ error: "Nope" }), { status: 429, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", f);
    render(<AgencyTable rows={rows} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Re-scan Alpha" }));
    });
    expect(f).toHaveBeenCalledWith("/api/channel?input=UCa");
    expect(await screen.findByRole("alert")).toHaveTextContent("Nope");
    vi.unstubAllGlobals();
  });
});

describe("<WeeklySummary />", () => {
  it("lists what got worse, or says nothing did", () => {
    render(<WeeklySummary worsened={[{ channelId: "UCa", title: "Alpha", from: 30, to: 60, change: 30, levelFrom: "medium", levelTo: "high" }]} />);
    expect(screen.getByRole("link", { name: "Alpha" })).toHaveAttribute("href", "/dashboard/UCa");
    expect(screen.getByText("score 30 → 60 (+30)")).toBeInTheDocument();
    expect(screen.getByText("Medium risk → High risk")).toBeInTheDocument();
    cleanup();
    render(<WeeklySummary worsened={[]} />);
    expect(screen.getByText(/No channel.s score rose in the last 7 days/)).toBeInTheDocument();
  });
});
