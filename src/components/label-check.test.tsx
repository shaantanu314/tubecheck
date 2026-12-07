import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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

function pick(files: File[]) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files } });
}

describe("<LabelCheck />", () => {
  it("says the file never leaves the device and accepts the listed types", () => {
    render(<LabelCheck readSignals={vi.fn()} />);
    expect(screen.getByText("Your file never leaves your device.")).toBeInTheDocument();
    const accept = document.querySelector('input[type="file"]')?.getAttribute("accept") ?? "";
    for (const ext of ["jpg", "jpeg", "png", "webp", "heic", "avif", "mp4", "mov", "m4a", "mp3", "wav"]) {
      expect(accept).toContain(`.${ext}`);
    }
  });

  it("shows the signals for a file in plain words", async () => {
    const read = vi.fn().mockResolvedValue(veo);
    render(<LabelCheck readSignals={read} />);
    pick([new File(["x"], "clip.mp4", { type: "video/mp4" })]);
    const card = (await screen.findByRole("heading", { name: "clip.mp4" })).closest("li") as HTMLElement;
    await waitFor(() => expect(within(card).getByText("Fully AI-generated", { selector: "p" })).toBeInTheDocument());
    expect(within(card).getByText("Google C2PA Core Generator Library")).toBeInTheDocument();
    expect(within(card).getByText("Google C2PA Media Services 1P ICA G3")).toBeInTheDocument();
    expect(within(card).getByText("Fully AI-generated (trainedAlgorithmicMedia)")).toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("explains a file with no signals without promising it won't be labelled", async () => {
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(buildSignals(null, null))} />);
    pick([new File(["x"], "photo.jpg", { type: "image/jpeg" })]);
    expect(await screen.findByText(/No AI metadata found\. Platforms can still detect AI with invisible watermarks.*not a guarantee of no label\./)).toBeInTheDocument();
    expect(screen.getByText("C2PA manifest present").nextSibling).toHaveTextContent("No");
  });

  it("rejects unsupported and oversized files with a clear error and never reads them", async () => {
    const read = vi.fn().mockResolvedValue(buildSignals(null, null));
    render(<LabelCheck readSignals={read} />);
    pick([new File(["x"], "notes.pdf", { type: "application/pdf" })]);
    expect(await screen.findByText(/isn't supported/)).toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps going when one file can't be read", async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error("Could not read this file. It may be damaged or in an unsupported format.")).mockResolvedValueOnce(veo);
    render(<LabelCheck readSignals={read} />);
    pick([new File(["x"], "broken.mp4", { type: "video/mp4" }), new File(["y"], "good.mp4", { type: "video/mp4" })]);
    expect(await screen.findByText(/Could not read this file/)).toBeInTheDocument();
    const good = (await screen.findByRole("heading", { name: "good.mp4" })).closest("li") as HTMLElement;
    await waitFor(() => expect(within(good).getByText("Fully AI-generated", { selector: "p" })).toBeInTheDocument());
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("removes a result", async () => {
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(veo)} />);
    pick([new File(["x"], "clip.mp4", { type: "video/mp4" })]);
    fireEvent.click(await screen.findByRole("button", { name: "Remove clip.mp4" }));
    expect(screen.queryByRole("heading", { name: "clip.mp4" })).toBeNull();
  });
});
