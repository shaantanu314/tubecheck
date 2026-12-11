import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LabelCheck } from "./label-check";
import { HowToSayIt, needsDisclosure } from "./how-to-say-it";
import { buildSignals, parseManifestStore } from "@/lib/provenance";
import { EMPTY_ANSWERS } from "@/lib/aiLabelVerdict";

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

async function open(signals = buildSignals(null, null)) {
  render(<LabelCheck readSignals={vi.fn().mockResolvedValue(signals)} />);
  pick([new File(["x"], "clip.mp4", { type: "video/mp4" })]);
  await screen.findByRole("heading", { name: "Do you need to disclose it?" });
}

function answerRealisticAi() {
  fireEvent.click(screen.getByRole("radio", { name: "Fully AI-generated" }));
  const yes = screen.getAllByRole("radio", { name: "Yes" });
  const no = screen.getAllByRole("radio", { name: "No" });
  fireEvent.click(yes[0]);
  fireEvent.click(no[1]);
  fireEvent.click(screen.getByRole("radio", { name: "No synthetic voice" }));
  fireEvent.click(screen.getByRole("radio", { name: "No AI-generated music" }));
}

describe("needsDisclosure", () => {
  it("is true for must-disclose and auto-label verdicts only", () => {
    expect(needsDisclosure([{ verdict: "must-disclose" }])).toBe(true);
    expect(needsDisclosure([{ verdict: "auto-label-likely" }])).toBe(true);
    expect(needsDisclosure([{ verdict: "auto-label-permanent" }])).toBe(true);
    expect(needsDisclosure([{ verdict: "no-label-needed" }, { verdict: "unclear" }])).toBe(false);
  });
});

describe("<HowToSayIt />", () => {
  it("renders nothing when no platform needs a disclosure", () => {
    const { container } = render(<HowToSayIt answers={EMPTY_ANSWERS} results={[{ verdict: "unclear" }]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("<LabelCheck /> how to say it", () => {
  it("is hidden until a platform needs a disclosure", async () => {
    await open();
    expect(screen.queryByRole("heading", { name: "How to say it" })).toBeNull();
    answerRealisticAi();
    expect(await screen.findByRole("heading", { name: "How to say it" })).toBeInTheDocument();
  });

  it("is shown for an auto-labelled file", async () => {
    await open(veo);
    expect(await screen.findByRole("heading", { name: "How to say it" })).toBeInTheDocument();
  });

  it("writes a caption line from the answers and the tools, which the person can edit and copy", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await open();
    answerRealisticAi();
    const caption = (await screen.findByLabelText("Caption line")) as HTMLTextAreaElement;
    expect(caption.value).toBe("AI used for: the visuals.");

    fireEvent.change(screen.getByLabelText(/Tools or models you used/), { target: { value: "Veo 3.1, ElevenLabs" } });
    expect((screen.getByLabelText("Caption line") as HTMLTextAreaElement).value).toBe("AI used for: the visuals (Veo 3.1) and the voiceover (ElevenLabs).");

    fireEvent.change(screen.getByLabelText("Caption line"), { target: { value: "Made with AI: the visuals (Veo 3.1). I wrote the script." } });
    fireEvent.click(screen.getByRole("button", { name: "Copy caption" }));
    expect(writeText).toHaveBeenCalledWith("Made with AI: the visuals (Veo 3.1). I wrote the script.");
    expect(await screen.findByText("Copied.")).toBeInTheDocument();
  });

  it("says the caption doesn't replace the platform toggle", async () => {
    await open(veo);
    expect(await screen.findByText(/The caption doesn't replace the platform's AI setting/)).toBeInTheDocument();
  });

  it("shows the research with sources, dates and the limits of the evidence", async () => {
    await open(veo);
    const card = (await screen.findByRole("heading", { name: "How to say it" })).closest("section") as HTMLElement;
    expect(within(card).getByRole("heading", { name: "What the research says" })).toBeInTheDocument();
    expect(within(card).getByText(/Disclosing AI content alone won't limit a video's audience/)).toBeInTheDocument();
    expect(within(card).getByText(/about 700 people/)).toBeInTheDocument();
    expect(within(card).getByText(/about 1 million TikTok posts/)).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "YouTube Help" })).toHaveAttribute("href", "https://support.google.com/youtube/answer/14328491");
    expect(within(card).getAllByText(/Read 2026-12-05/).length).toBe(3);
    expect(within(card).getByText("Evidence is limited and not from YouTube/Instagram production data; labels can cost some engagement, hiding AI use risks more.")).toBeInTheDocument();
  });

  it("carries the note for illustrated and animated channels", async () => {
    await open(veo);
    expect(await screen.findByText(/Don't make realistic content look stylised just to avoid a label/)).toBeInTheDocument();
  });

  it("gives no caption line when the answers say AI only helped with the script", async () => {
    await open(veo);
    fireEvent.click(screen.getByRole("radio", { name: /AI only for script, captions/ }));
    expect(screen.getByText(/don.t call for an AI caption line/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Caption line")).toBeNull();
  });
});
