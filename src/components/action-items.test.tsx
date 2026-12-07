import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActionItem } from "@/lib/actionItems";
import { ChannelWorkspace } from "./channel-workspace";
import { ActionItems } from "./action-items";
import { result, uploads } from "@/test/reportFixture";
import { buildSaveScanInput, saveScanSchema, type SavedScan } from "@/lib/scanTypes";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const item = (over: Partial<ActionItem>): ActionItem => ({
  id: "64b7f0c2a1d3e4f5a6b7c8d1", channelId: "UCabc", key: "plan:titleTemplate", signal: "titleTemplate", videoIds: ["vid00000001"],
  title: "Retitle the series", detail: "Rewrite the title.", impact: 36, status: "todo", note: "", createdAt: "2026-12-04T00:00:00.000Z", updatedAt: "2026-12-04T00:00:00.000Z", ...over,
});
const titles = { vid00000001: "Top 10 facts" };
const jsonRes = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe("<ActionItems />", () => {
  it("groups by impact (biggest first), shows counts and links the affected videos", () => {
    render(
      <ActionItems
        items={[item({ id: "64b7f0c2a1d3e4f5a6b7c8d2", key: "plan:x", title: "Small fix", impact: 2 }), item({}), item({ id: "64b7f0c2a1d3e4f5a6b7c8d3", key: "plan:y", title: "Done one", status: "done", impact: 6 })]}
        looksFixed={[]}
        videoTitles={titles}
        onChange={() => {}}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("2 to do · 1 done · 0 won't fix");
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(["High impact (10 or more points)", "Medium impact (4 to 9 points)", "Low impact (under 4 points)"]);
    expect(screen.getByText("about 36 points")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Top 10 facts/ })[0]).toHaveAttribute("href", "https://www.youtube.com/watch?v=vid00000001");
  });

  it("marks an item that a later scan verified as done (verified), with the scan date", () => {
    render(
      <ActionItems items={[item({ status: "done", verifiedAt: "2026-12-06T10:00:00.000Z" }), item({ id: "64b7f0c2a1d3e4f5a6b7c8d2", key: "plan:y", title: "By hand", status: "done" })]} looksFixed={[]} videoTitles={titles} onChange={() => {}} />,
    );
    expect(screen.getAllByText(/Done \(verified\)/)).toHaveLength(1);
    expect(screen.getByText("Done (verified): gone in the scan of 6 Dec 2026")).toBeInTheDocument();
  });

  it("saves a status change with PATCH and reports it", async () => {
    const saved = item({ status: "done" });
    const f = vi.fn(async () => jsonRes({ item: saved }));
    vi.stubGlobal("fetch", f);
    const onChange = vi.fn();
    render(<ActionItems items={[item({})]} looksFixed={[]} videoTitles={titles} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Status for Retitle the series"), { target: { value: "done" } });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(saved));
    expect(f).toHaveBeenCalledWith("/api/action-items/64b7f0c2a1d3e4f5a6b7c8d1", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ status: "done" }) }));
  });

  it("saves the note when the field loses focus, and only if it changed", async () => {
    const f = vi.fn(async () => jsonRes({ item: item({ note: "started" }) }));
    vi.stubGlobal("fetch", f);
    const onChange = vi.fn();
    render(<ActionItems items={[item({})]} looksFixed={[]} videoTitles={titles} onChange={onChange} />);
    const box = screen.getByLabelText("Note for Retitle the series");
    fireEvent.blur(box);
    expect(f).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "started" } });
    fireEvent.blur(box);
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ note: "started" });
  });

  it("shows an error and changes nothing when saving fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonRes({ error: "x" }, 503)));
    const onChange = vi.fn();
    render(<ActionItems items={[item({})]} looksFixed={[]} videoTitles={titles} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Status for Retitle the series"), { target: { value: "wont_fix" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Status for Retitle the series")).toHaveValue("todo");
  });

  it("flags items that look fixed but never closes them by itself", async () => {
    const f = vi.fn(async () => jsonRes({ item: item({ status: "done" }) }));
    vi.stubGlobal("fetch", f);
    render(<ActionItems items={[item({})]} looksFixed={["plan:titleTemplate"]} videoTitles={titles} onChange={() => {}} />);
    expect(screen.getByText(/Looks fixed — confirm/)).toBeInTheDocument();
    expect(f).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Mark as done" }));
    await waitFor(() => expect(f).toHaveBeenCalledTimes(1));
  });

  it("keeps a note saved on blur while a status change is still in flight, in order", async () => {
    let releaseFirst!: (r: Response) => void;
    const f = vi
      .fn()
      .mockImplementationOnce(() => new Promise<Response>((r) => (releaseFirst = r)))
      .mockImplementation(async () => jsonRes({ item: item({ status: "done", note: "retitled" }) }));
    vi.stubGlobal("fetch", f);
    render(<ActionItems items={[item({})]} looksFixed={[]} videoTitles={titles} onChange={() => {}} />);

    fireEvent.change(screen.getByLabelText("Status for Retitle the series"), { target: { value: "done" } });
    const note = screen.getByLabelText("Note for Retitle the series");
    fireEvent.change(note, { target: { value: "retitled" } });
    fireEvent.blur(note); // the status request has not finished yet
    await waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(f).toHaveBeenCalledTimes(1); // the note waits its turn rather than being dropped...

    releaseFirst(jsonRes({ item: item({ status: "done" }) }));
    await waitFor(() => expect(f).toHaveBeenCalledTimes(2)); // ...and is sent once the first finishes
    const bodies = f.mock.calls.map((c) => JSON.parse((c as unknown as [string, RequestInit])[1].body as string));
    expect(bodies).toEqual([{ status: "done" }, { note: "retitled" }]);
  });

  it("says when there is nothing to do", () => {
    render(<ActionItems items={[]} looksFixed={[]} videoTitles={{}} onChange={() => {}} />);
    expect(screen.getByText(/Nothing to do/)).toBeInTheDocument();
  });
});

describe("<ChannelWorkspace />", () => {
  const body = saveScanSchema.parse(buildSaveScanInput({ channelId: "UCabc", channelTitle: "Saved Channel", uploads, result }));
  const scan: SavedScan = { id: "x", channelId: "UCabc", channelTitle: "Saved Channel", scannedAt: "2026-12-04T10:00:00.000Z", score: 56, level: "high", uploads: body.uploads as SavedScan["uploads"], result: body.result as unknown as SavedScan["result"] };

  it("shows the items above the saved report and drops the looks-fixed prompt once an item is closed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonRes({ item: item({ status: "done" }) })));
    render(<ChannelWorkspace scan={scan} initialItems={[item({})]} looksFixed={["plan:titleTemplate"]} />);
    expect(screen.getByRole("heading", { name: "Action items" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Report for Saved Channel" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mark as done" }));
    await waitFor(() => expect(screen.queryByText(/Looks fixed — confirm/)).toBeNull());
    expect(within(screen.getByRole("region", { name: "Action items" }) ).getByRole("status")).toHaveTextContent("0 to do · 1 done");
  });
});
