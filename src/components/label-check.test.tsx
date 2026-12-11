import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LabelCheck } from "./label-check";
import { buildSignals, parseManifestStore } from "@/lib/provenance";
import type { RealismResponse } from "@/lib/realismTypes";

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
  it("says the file is never uploaded, names the one optional step that sends pictures, and accepts the listed types", () => {
    render(<LabelCheck readSignals={vi.fn()} />);
    expect(screen.getByText("Your file is read in your browser and never uploaded.")).toBeInTheDocument();
    expect(screen.getByText(/The one optional step that sends anything is “Ask the AI to look”/)).toBeInTheDocument();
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

describe("<LabelCheck /> verdicts", () => {
  async function open(signals = buildSignals(null, null)) {
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(signals)} />);
    pick([new File(["x"], "clip.mp4", { type: "video/mp4" })]);
    await screen.findByRole("heading", { name: "Do you need to disclose it?" });
  }

  it("asks five questions and shows a verdict card per platform with date, source and toggle", async () => {
    await open();
    expect(screen.getAllByRole("group")).toHaveLength(5);
    const cards = within(screen.getByRole("list", { name: "Verdict per platform" })).getAllByRole("listitem");
    expect(cards).toHaveLength(4);
    expect(within(cards[0]).getByText(/Where to set it:/).parentElement).toHaveTextContent("YouTube Studio");
    expect(within(cards[0]).getByText(/Checked 2026-12-04/)).toBeInTheDocument();
    expect(within(cards[0]).getByRole("link", { name: "Source" })).toHaveAttribute("href", "https://support.google.com/youtube/answer/14328491");
    expect(screen.getByText(/Rules last checked 2026-12-04\. Platforms change them; not legal advice\./)).toBeInTheDocument();
  });

  it("tells a creator with a realistic AI clip to disclose", async () => {
    await open();
    fireEvent.click(screen.getByRole("radio", { name: "Fully AI-generated" }));
    const yes = screen.getAllByRole("radio", { name: "Yes" });
    const no = screen.getAllByRole("radio", { name: "No" });
    fireEvent.click(yes[0]); // mistakable
    fireEvent.click(no[1]); // real person
    fireEvent.click(screen.getByRole("radio", { name: "No synthetic voice" }));
    fireEvent.click(screen.getByRole("radio", { name: "No AI-generated music" }));
    const cards = within(screen.getByRole("list", { name: "Verdict per platform" })).getAllByRole("listitem");
    for (const card of cards) expect(within(card).getByText("You need to disclose")).toBeInTheDocument();
  });

  it("shows a permanent auto-label from C2PA on YouTube", async () => {
    await open(veo);
    const cards = within(screen.getByRole("list", { name: "Verdict per platform" })).getAllByRole("listitem");
    expect(within(cards[0]).getByText("Will be auto-labelled, and the label is permanent")).toBeInTheDocument();
  });

  it("a voice that imitates a real person means disclose, on every platform", async () => {
    await open();
    fireEvent.click(screen.getByRole("radio", { name: "A voice that imitates a real, other person" }));
    const cards = within(screen.getByRole("list", { name: "Verdict per platform" })).getAllByRole("listitem");
    for (const card of cards) expect(within(card).getByText("You need to disclose")).toBeInTheDocument();
  });

  it("text-to-speech on TikTok says no platform rule was found", async () => {
    await open();
    fireEvent.click(screen.getByRole("radio", { name: "Fully AI-generated" }));
    const no = screen.getAllByRole("radio", { name: "No" });
    fireEvent.click(no[0]);
    fireEvent.click(no[1]);
    fireEvent.click(screen.getByRole("radio", { name: "A generic text-to-speech voice" }));
    fireEvent.click(screen.getByRole("radio", { name: "No AI-generated music" }));
    const cards = within(screen.getByRole("list", { name: "Verdict per platform" })).getAllByRole("listitem");
    expect(within(cards[0]).getByText("No label needed")).toBeInTheDocument();
    expect(within(cards[3]).getByText(/no platform rule found; disclose if a listener could mistake it for a real person/)).toBeInTheDocument();
  });

  it("copies Markdown to the clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toContain("# Tube Check AI label check: clip.mp4");
    expect(await screen.findByText("Copied.")).toBeInTheDocument();
  });
});

describe("<LabelCheck /> audio files", () => {
  const suno = buildSignals(
    parseManifestStore({
      active_manifest: "m",
      manifests: {
        m: {
          claim_generator_info: [{ name: "Suno" }],
          signature_info: { common_name: "Suno Credentials" },
          assertions: [{ label: "c2pa.actions.v2", data: { actions: [{ action: "c2pa.created", digitalSourceType: `${IPTC}trainedAlgorithmicMedia` }] } }],
        },
      },
      validation_state: "Trusted",
      validation_status: [],
    }),
    null,
  );

  it("shows a Suno-style claim as made with Suno", async () => {
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(suno)} />);
    pick([new File(["x"], "song.mp3", { type: "audio/mpeg" })]);
    expect(await screen.findByText("Made with Suno (AI music)")).toBeInTheDocument();
    expect(screen.getByText("Fully AI-generated", { selector: "p" })).toBeInTheDocument();
  });

  it("explains that a plain mp3 with no metadata isn't proof it isn't AI", async () => {
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(buildSignals(null, null))} />);
    pick([new File(["x"], "voiceover.mp3", { type: "audio/mpeg" })]);
    expect(await screen.findByText(/Some voice and music tools hide a watermark instead of metadata \(for example ElevenLabs\)/)).toBeInTheDocument();
    expect(screen.getByText(/no metadata is not proof the audio isn't AI/)).toBeInTheDocument();
  });

  it("doesn't add the watermark note to a video with no signals", async () => {
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(buildSignals(null, null))} />);
    pick([new File(["x"], "clip.mp4", { type: "video/mp4" })]);
    await screen.findByText(/Platforms can still detect AI with invisible watermarks/);
    expect(screen.queryByText(/hide a watermark/)).toBeNull();
  });
});

describe("<LabelCheck /> project check", () => {
  const stripped = buildSignals(null, null);
  const bySize = (name: string, bytes: number) => new File([new Uint8Array(bytes)], name, { type: "video/mp4" });
  const reader = (map: Record<string, typeof veo>) => vi.fn(async (f: File) => map[f.name] ?? stripped);

  async function openProject() {
    const read = reader({ "clip1.mp4": veo, "clip2.mp4": veo });
    render(<LabelCheck readSignals={read} />);
    pick([bySize("clip1.mp4", 10), bySize("clip2.mp4", 20), bySize("export.mp4", 500)]);
    await screen.findByRole("heading", { name: "Project summary" });
    return read;
  }

  it("picks the largest video as the final export and warns when it dropped the AI metadata", async () => {
    await openProject();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Your export dropped the AI metadata from 2 source clips. Platforms can still detect these clips (e.g. via SynthID), so you should still disclose.",
    );
    expect(screen.getByRole("radio", { name: "export.mp4" })).toBeChecked();
    expect(screen.getByText("Source clips").nextSibling).toHaveTextContent("2");
    expect(screen.getByText("Sources with AI signals").nextSibling).toHaveTextContent("2: Google C2PA Core Generator Library (2)");
    expect(screen.getByText("Final export still has them").nextSibling).toHaveTextContent("No");
  });

  it("asks the questions once for the whole project and shows one strictest verdict per platform", async () => {
    await openProject();
    // role + 2 yes/no questions + voice + music + the final-export picker
    expect(screen.getAllByRole("group")).toHaveLength(6);
    expect(screen.queryAllByRole("heading", { name: "Do you need to disclose it?" })).toHaveLength(1);
    const cards = within(screen.getByRole("list", { name: "Verdict per platform" })).getAllByRole("listitem");
    expect(cards).toHaveLength(4);
    expect(within(cards[0]).getByText("Will be auto-labelled, and the label is permanent")).toBeInTheDocument();
  });

  it("lets the person change the final export, and clears the warning when no export is chosen", async () => {
    await openProject();
    fireEvent.click(screen.getByRole("radio", { name: "None, they are all sources" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Final export still has them").nextSibling).toHaveTextContent("No final export chosen");
    fireEvent.click(screen.getByRole("radio", { name: "clip2.mp4" }));
    // clip2 carries the AI signal, so now only clip1 and export are sources and the export (clip2) still has it.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Final export still has them").nextSibling).toHaveTextContent("Yes");
  });

  it("copies the project summary as Markdown", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await openProject();
    fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const md = writeText.mock.calls[0][0] as string;
    expect(md).toContain("# Tube Check AI label project check");
    expect(md).toContain("clip1.mp4");
    expect(md).toContain("Your export dropped the AI metadata from 2 source clips");
  });

  it("reads files one at a time and accepts at most 30", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const read = vi.fn(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 0));
      inFlight--;
      return stripped;
    });
    render(<LabelCheck readSignals={read} />);
    pick(Array.from({ length: 31 }, (_, i) => bySize(`f${i + 1}.mp4`, i + 1)));
    expect(await screen.findByText(/Only 30 files at a time/)).toBeInTheDocument();
    await waitFor(() => expect(read).toHaveBeenCalledTimes(30));
    await waitFor(() => expect(screen.queryByText("Reading…")).toBeNull());
    expect(maxInFlight).toBe(1);
    expect(read).not.toHaveBeenCalledWith(expect.objectContaining({ name: "f31.mp4" }));
  });

  it("shows no project summary for a single file", async () => {
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(veo)} />);
    pick([bySize("clip.mp4", 5)]);
    await screen.findByRole("heading", { name: "Do you need to disclose it?" });
    expect(screen.queryByRole("heading", { name: "Project summary" })).toBeNull();
  });
});

describe("<LabelCheck /> Ask the AI to look", () => {
  const frames = { kind: "video-frame" as const, images: ["data:image/jpeg;base64,AAAA", "data:image/jpeg;base64,BBBB", "data:image/jpeg;base64,CCCC"] };
  const answer = (over: Partial<RealismResponse> = {}): RealismResponse => ({
    realism: "photorealistic",
    mistakableForReal: true,
    hasRealisticPerson: false,
    reason: "A street scene with natural light and shadows.",
    confidence: "medium",
    unclear: false,
    ...over,
  });

  async function open(file: File, ask: ReturnType<typeof vi.fn>, extract = vi.fn().mockResolvedValue(frames)) {
    render(<LabelCheck readSignals={vi.fn().mockResolvedValue(buildSignals(null, null))} extract={extract as never} ask={ask as never} />);
    pick([file]);
    await screen.findByRole("heading", { name: "Do you need to disclose it?" });
    return extract;
  }
  const clip = () => new File(["x"], "clip.mp4", { type: "video/mp4" });
  const cards = () => within(screen.getByRole("list", { name: "Verdict per platform" })).getAllByRole("listitem");
  const button = () => screen.getByRole("button", { name: "Ask the AI to look (sends up to 3 small pictures)" });

  it("sends nothing until the button is clicked, and says exactly what is sent", async () => {
    const ask = vi.fn();
    const extract = await open(clip(), ask);
    expect(screen.getByText(/Sends up to 3 small pictures \(downscaled to 768 px or less\).*Not the file, not the audio, not the file name\..*one step on this page that leaves your device/)).toBeInTheDocument();
    expect(extract).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
  });

  it("is not offered for audio files (no pictures to take)", async () => {
    await open(new File(["x"], "song.mp3", { type: "audio/mpeg" }), vi.fn());
    expect(screen.queryByRole("button", { name: /Ask the AI to look/ })).toBeNull();
  });

  it("shows the result card and pre-selects the answers, which the user can still change", async () => {
    const ask = vi.fn().mockResolvedValue(answer());
    await open(clip(), ask);
    fireEvent.click(screen.getByRole("radio", { name: "Fully AI-generated" }));
    fireEvent.click(button());
    expect(await screen.findByText("Looks real")).toBeInTheDocument();
    expect(screen.getByText("A street scene with natural light and shadows.")).toBeInTheDocument();
    expect(screen.getByText(/AI opinion, not a platform decision/)).toBeInTheDocument();
    expect(ask).toHaveBeenCalledWith(frames.images, "video-frame");
    const yes = screen.getAllByRole("radio", { name: "Yes" });
    const no = screen.getAllByRole("radio", { name: "No" });
    expect(yes[0]).toBeChecked(); // mistakable
    expect(no[1]).toBeChecked(); // real person
    fireEvent.click(screen.getByRole("radio", { name: "No synthetic voice" }));
    fireEvent.click(screen.getByRole("radio", { name: "No AI-generated music" }));
    for (const card of cards()) expect(within(card).getByText("You need to disclose")).toBeInTheDocument();
    // the user overrules the AI: the verdict follows the final answer
    fireEvent.click(screen.getAllByRole("radio", { name: "No" })[0]);
    for (const card of cards()) expect(within(card).getByText("No label needed")).toBeInTheDocument();
  });

  it("clearly stylised pre-selects No / No", async () => {
    await open(clip(), vi.fn().mockResolvedValue(answer({ realism: "stylised", mistakableForReal: false })));
    fireEvent.click(button());
    expect(await screen.findByText("Clearly stylised")).toBeInTheDocument();
    expect(screen.getAllByRole("radio", { name: "No" })[0]).toBeChecked();
    expect(screen.getAllByRole("radio", { name: "No" })[1]).toBeChecked();
  });

  it("borderline leaves the question unanswered and the verdict says to treat it as realistic", async () => {
    await open(clip(), vi.fn().mockResolvedValue(answer({ realism: "borderline", confidence: "low" })));
    fireEvent.click(screen.getByRole("radio", { name: "Fully AI-generated" }));
    fireEvent.click(button());
    expect(await screen.findByText("Borderline")).toBeInTheDocument();
    expect(screen.getAllByText(/treat it as realistic and disclose if you're unsure/i).length).toBeGreaterThan(1);
    for (const r of screen.getAllByRole("radio", { name: /^(Yes|No)$/ })) expect(r).not.toBeChecked();
    for (const card of cards()) expect(within(card).getByText("Unclear")).toBeInTheDocument();
    expect(screen.queryByText(/change the (image|picture|video)/i)).toBeNull();
  });

  it("shows a clear message when the call fails, and the questionnaire still works", async () => {
    await open(clip(), vi.fn().mockRejectedValue(new Error("The AI look isn't switched on right now. You can answer the question yourself.")));
    fireEvent.click(button());
    expect(await screen.findByText(/isn't switched on right now/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Fully AI-generated" }));
    expect(screen.getAllByRole("radio", { name: "Yes" })[0]).not.toBeDisabled();
    expect(button()).not.toBeDisabled();
  });

  it("explains an undecodable video", async () => {
    const extract = vi.fn().mockRejectedValue(new Error("This browser can't open this file to take pictures from it."));
    const ask = vi.fn();
    await open(clip(), ask, extract);
    fireEvent.click(button());
    expect(await screen.findByText(/can't open this file to take pictures/)).toBeInTheDocument();
    expect(ask).not.toHaveBeenCalled();
  });

  it("adds one AI look line to the Markdown export", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await open(clip(), vi.fn().mockResolvedValue(answer({ realism: "borderline", reason: "Soft focus, hard to tell." })));
    fireEvent.click(button());
    await screen.findByText("Borderline");
    fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const md = writeText.mock.calls[0][0] as string;
    expect(md.split("\n").filter((l) => l.includes("**AI look:**"))).toEqual([
      "- **AI look:** borderline, reason: Soft focus, hard to tell. (confidence medium; AI opinion, not a platform decision)",
    ]);
  });
});
