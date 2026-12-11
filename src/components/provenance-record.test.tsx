import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LabelCheck } from "./label-check";
import { buildSignals, parseManifestStore } from "@/lib/provenance";

afterEach(cleanup);

const IPTC = "http://cv.iptc.org/newscodes/digitalsourcetype/";
const veo = buildSignals(
  parseManifestStore({
    active_manifest: "m",
    manifests: {
      m: {
        claim_generator_info: [{ name: "Google C2PA Core Generator Library" }],
        signature_info: { common_name: "Google C2PA Media Services 1P ICA G3" },
        assertions: [{ label: "c2pa.actions.v2", data: { actions: [{ action: "c2pa.created", digitalSourceType: `${IPTC}trainedAlgorithmicMedia` }] } }],
      },
    },
    validation_state: "Trusted",
    validation_status: [],
  }),
  null,
);
const none = buildSignals(null, null);
const HASH = "ab".repeat(32);

function pick(files: File[]) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files } });
}

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsText(blob);
  });
}

let blobs: Blob[] = [];
let downloads: string[] = [];
beforeEach(() => {
  blobs = [];
  downloads = [];
  URL.createObjectURL = vi.fn((b: Blob | MediaSource) => {
    blobs.push(b as Blob);
    return "blob:test";
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
});

describe("Provenance record panel", () => {
  it("shows the panel and the file's hash for a single file", async () => {
    const hashFile = vi.fn().mockResolvedValue(HASH);
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(veo)} hashFile={hashFile} />);
    pick([new File(["x"], "clip.mp4", { type: "video/mp4" })]);
    expect(await screen.findByRole("heading", { name: "Provenance record" })).toBeInTheDocument();
    expect(await screen.findByText(HASH)).toBeInTheDocument();
    expect(hashFile).toHaveBeenCalledTimes(1);
    expect(screen.getByText("A record helps you explain what you made. It does not guarantee a platform will reverse a decision.")).toBeInTheDocument();
  });

  it("shows progress and holds the downloads until hashing has finished", async () => {
    let finish!: (hex: string) => void;
    let progress!: (done: number, total: number) => void;
    const hashFile = vi.fn().mockImplementation(
      (_f: File, opts: { onProgress: (d: number, t: number) => void }) =>
        new Promise<string>((resolve) => {
          progress = opts.onProgress;
          finish = resolve;
        }),
    );
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(veo)} hashFile={hashFile} />);
    pick([new File(["x"], "clip.mp4", { type: "video/mp4" })]);
    const download = await screen.findByRole("button", { name: "Download JSON" });
    expect(download).toBeDisabled();
    expect(screen.getByText(/Waiting for 1 file hash/)).toBeInTheDocument();
    progress(250, 1000);
    expect(await screen.findByText(/Hashing in your browser… 25%/)).toBeInTheDocument();
    finish(HASH);
    await waitFor(() => expect(screen.getByRole("button", { name: "Download JSON" })).toBeEnabled());
    expect(screen.queryByText(/Waiting for/)).not.toBeInTheDocument();
  });

  it("downloads a versioned JSON record with the creator's fields, and says nothing is uploaded", async () => {
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(veo)} hashFile={vi.fn().mockResolvedValue(HASH)} />);
    pick([new File(["x"], "clip.mp4", { type: "video/mp4" })]);
    await screen.findByText(HASH);

    fireEvent.change(screen.getByLabelText("Add a tool or model"), { target: { value: "Veo 3.1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByLabelText("Add a tool or model"), { target: { value: "Suno" } });
    fireEvent.keyDown(screen.getByLabelText("Add a tool or model"), { key: "Enter" });
    fireEvent.change(screen.getByLabelText("Where your prompts or script are stored"), { target: { value: "Notion, Episode 12" } });
    fireEvent.change(screen.getByLabelText("Platform you posted on"), { target: { value: "youtube" } });
    fireEvent.change(screen.getByLabelText("Date posted"), { target: { value: "2026-12-10" } });
    fireEvent.change(screen.getByLabelText("Link to the post"), { target: { value: "https://youtu.be/abc" } });
    fireEvent.click(screen.getByLabelText("AI toggle was on"));
    fireEvent.change(screen.getByLabelText("Disclosure caption you used"), { target: { value: "AI used for the visuals." } });
    fireEvent.change(screen.getByLabelText(/^Name in the record/), { target: { value: "Episode 12" } });

    fireEvent.click(screen.getByRole("button", { name: "Download JSON" }));
    expect(downloads).toEqual([expect.stringMatching(/^provenance-record-\d{4}-\d{2}-\d{2}\.json$/)]);
    const record = JSON.parse(await readBlob(blobs[0]));
    expect(record.schema).toBe(1);
    expect(record.files[0]).toMatchObject({ name: "Episode 12", sha256: HASH, sizeBytes: 1 });
    expect(record.files[0].c2pa.tool).toBe("Google C2PA Core Generator Library");
    expect(record.creator).toMatchObject({
      toolsUsed: ["Veo 3.1", "Suno"],
      promptsStoredAt: "Notion, Episode 12",
      platform: "youtube",
      datePosted: "2026-12-10",
      postUrl: "https://youtu.be/abc",
      disclosure: { aiToggle: true, caption: "AI used for the visuals." },
    });
    expect(record.verdicts).toHaveLength(4);
  });

  it("downloads Markdown too", async () => {
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(none)} hashFile={vi.fn().mockResolvedValue(HASH)} />);
    pick([new File(["x"], "photo.jpg", { type: "image/jpeg" })]);
    await screen.findByText(HASH);
    fireEvent.click(screen.getByRole("button", { name: "Download Markdown" }));
    expect(downloads[0]).toMatch(/^provenance-record-\d{4}-\d{2}-\d{2}\.md$/);
    const md = await readBlob(blobs[0]);
    expect(md).toContain("# Provenance record");
    expect(md).toContain(HASH);
  });

  it("removes a tool chip", async () => {
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(veo)} hashFile={vi.fn().mockResolvedValue(HASH)} />);
    pick([new File(["x"], "clip.mp4", { type: "video/mp4" })]);
    await screen.findByText(HASH);
    fireEvent.change(screen.getByLabelText("Add a tool or model"), { target: { value: "Runway" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("list", { name: "Tools added" })).toHaveTextContent("Runway");
    fireEvent.click(screen.getByRole("button", { name: "Remove Runway" }));
    expect(screen.queryByRole("list", { name: "Tools added" })).not.toBeInTheDocument();
  });

  it("still lets you export when a hash could not be computed, and records that", async () => {
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(veo)} hashFile={vi.fn().mockRejectedValue(new Error("boom"))} />);
    pick([new File(["x"], "clip.mp4", { type: "video/mp4" })]);
    expect(await screen.findByText(/Couldn.t compute the hash/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Download JSON" }));
    expect(JSON.parse(await readBlob(blobs[0])).files[0].sha256).toBeNull();
  });

  it("builds one project record with every file and the lost-signal warning", async () => {
    const read = vi.fn().mockImplementation(async (f: File) => (f.name === "final.mp4" ? none : veo));
    const hashFile = vi.fn().mockImplementation(async (f: File) => (f.name === "final.mp4" ? "ff".repeat(32) : HASH));
    render(<LabelCheck readSignals={read} hashFile={hashFile} />);
    pick([new File(["a"], "clip1.mp4", { type: "video/mp4" }), new File(["bbbbbb"], "final.mp4", { type: "video/mp4" })]);
    const summary = (await screen.findByRole("heading", { name: "Project summary" })).closest("section") as HTMLElement;
    await waitFor(() => expect(within(summary).getByText("ff".repeat(32))).toBeInTheDocument());
    expect(within(summary).getAllByRole("heading", { name: "Provenance record" })).toHaveLength(1);
    fireEvent.click(within(summary).getByRole("button", { name: "Download JSON" }));
    const record = JSON.parse(await readBlob(blobs[0]));
    expect(record.files.map((f: { name: string; role: string }) => [f.name, f.role])).toEqual([
      ["clip1.mp4", "source"],
      ["final.mp4", "final"],
    ]);
    expect(record.project).toMatchObject({ provenanceLost: true, finalHasAi: false });
  });

  it("stops hashing a file that is removed", async () => {
    let signal!: AbortSignal;
    const hashFile = vi.fn().mockImplementation((_f: File, opts: { signal: AbortSignal }) => {
      signal = opts.signal;
      return new Promise<string>(() => {});
    });
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(veo)} hashFile={hashFile} />);
    pick([new File(["x"], "clip.mp4", { type: "video/mp4" })]);
    await screen.findByRole("heading", { name: "Provenance record" });
    fireEvent.click(screen.getByRole("button", { name: "Remove clip.mp4" }));
    expect(signal.aborted).toBe(true);
  });
});
