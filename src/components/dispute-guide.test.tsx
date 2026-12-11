import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DisputeAdviceCard, DisputeGuide } from "./dispute-guide";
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

describe("<DisputeGuide />", () => {
  it("has one section with a card per platform, driven by the rules data", () => {
    const { container } = render(<DisputeGuide />);
    expect(container.querySelector("section#label-wrong")).not.toBeNull();
    expect(screen.getByRole("heading", { name: "Label wrong, or reach dropped?" })).toBeInTheDocument();
    for (const name of ["YouTube", "Instagram", "Facebook", "TikTok"]) expect(screen.getByRole("heading", { name })).toBeInTheDocument();
  });

  it("YouTube: how to change the disclosure and which cases are permanent", () => {
    render(<DisputeGuide />);
    expect(screen.getByText(/selecting No in the AI disclosure survey/)).toBeInTheDocument();
    expect(screen.getByText("Content that carries C2PA metadata.")).toBeInTheDocument();
    expect(screen.getByText("Content YouTube has manually reviewed.")).toBeInTheDocument();
    expect(screen.getByText(/changing it is pointless: disclose correctly next time instead/)).toBeInTheDocument();
  });

  it("Instagram: Account Status, both routes, and no promise about what Meta wants", () => {
    render(<DisputeGuide />);
    expect(screen.getByText(/Open Account Status/)).toBeInTheDocument();
    expect(screen.getByText(/add the label\. Instagram says adding it also restores eligibility/)).toBeInTheDocument();
    expect(screen.getByText(/appeal it from Account Status/)).toBeInTheDocument();
    expect(screen.getByText("Meta does not say what evidence it wants; we can't promise an outcome.")).toBeInTheDocument();
  });

  it("TikTok points to TikTok's own help, and every card has a date and a source", () => {
    render(<DisputeGuide />);
    expect(screen.getByText("TikTok: see TikTok's own help for how to dispute a label.")).toBeInTheDocument();
    expect(screen.getAllByText(/Checked 2026-12-05/)).toHaveLength(4);
    expect(screen.getAllByRole("link", { name: "Source" })).toHaveLength(4);
  });

  it("lists what to gather first", () => {
    render(<DisputeGuide />);
    expect(screen.getByRole("heading", { name: "What to gather before you appeal" })).toBeInTheDocument();
    expect(screen.getByText(/The source files/)).toBeInTheDocument();
    expect(screen.getByText(/What you disclosed: whether the AI toggle was on/)).toBeInTheDocument();
  });
});

describe("<DisputeAdviceCard />", () => {
  it("says the label is probably right when the verdict says disclose", () => {
    render(<DisputeAdviceCard verdicts={["auto-label-permanent"]} signalsFound />);
    expect(screen.getByText("The label is probably right: disclose and move on.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "What each platform says you can do" })).toHaveAttribute("href", "#label-wrong");
  });

  it("says you can appeal, with the checklist, when there are no signals and no label is needed", () => {
    render(<DisputeAdviceCard verdicts={["no-label-needed", "no-label-needed"]} signalsFound={false} />);
    expect(screen.getByText("You can appeal.")).toBeInTheDocument();
    expect(screen.getByText(/The source files/)).toBeInTheDocument();
  });

  it("says to check the file first when it is unclear", () => {
    render(<DisputeAdviceCard verdicts={["unclear"]} signalsFound={null} />);
    expect(screen.getByText("Check the file first.")).toBeInTheDocument();
  });
});

describe("<LabelCheck /> dispute card", () => {
  it("shows the advice under the verdicts of a file with AI credentials", async () => {
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(veo)} />);
    pick([new File(["x"], "clip.mp4", { type: "video/mp4" })]);
    const card = (await screen.findByRole("region", { name: "Label wrong, or reach dropped?" })) as HTMLElement;
    expect(within(card).getByText("The label is probably right: disclose and move on.")).toBeInTheDocument();
  });

  it("says check the file first for a clean file before any answers", async () => {
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(buildSignals(null, null))} />);
    pick([new File(["x"], "photo.jpg", { type: "image/jpeg" })]);
    const card = (await screen.findByRole("region", { name: "Label wrong, or reach dropped?" })) as HTMLElement;
    expect(within(card).getByText("Check the file first.")).toBeInTheDocument();
  });
});
