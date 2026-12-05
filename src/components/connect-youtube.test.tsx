import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const linkSocial = vi.fn();
const replace = vi.fn();
vi.mock("@/lib/auth-client", () => ({ authClient: { linkSocial: (...a: unknown[]) => linkSocial(...a) } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

import { YT_SCOPES } from "@/lib/youtubeScopes";
import { ConnectYoutube } from "./connect-youtube";

const none = { connected: false, channels: [] };
const some = { connected: true, channels: [{ channelId: "UCabcdefghijklmnopqrstuv", title: "My Channel" }] };

beforeEach(() => {
  linkSocial.mockReset();
  replace.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ConnectYoutube", () => {
  it("links Google with both YouTube scopes and comes back to the dashboard", async () => {
    linkSocial.mockResolvedValue({ data: {} });
    render(<ConnectYoutube initial={none} />);
    fireEvent.click(screen.getByRole("button", { name: "Connect YouTube" }));
    await waitFor(() => expect(linkSocial).toHaveBeenCalled());
    const arg = linkSocial.mock.calls[0][0];
    expect(arg.provider).toBe("google");
    expect(arg.scopes).toEqual([...YT_SCOPES]);
    expect(arg.callbackURL).toBe("/dashboard?youtube=connect");
  });

  it("shows an error when linking can't start", async () => {
    linkSocial.mockResolvedValue({ error: { message: "Nope" } });
    render(<ConnectYoutube initial={none} />);
    fireEvent.click(screen.getByRole("button", { name: "Connect YouTube" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nope");
  });

  it("is disabled, with a note, when Google isn't configured", () => {
    render(<ConnectYoutube initial={none} googleReady={false} />);
    expect(screen.getByRole("button", { name: "Connect YouTube" })).toBeDisabled();
    expect(screen.getByText(/isn't set up/)).toBeInTheDocument();
  });

  it("on return from Google, asks the server to finish and shows the connected channel", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(some), { status: 200 }));
    vi.stubGlobal("fetch", f);
    render(<ConnectYoutube initial={none} finishing />);
    expect(screen.getByRole("status")).toHaveTextContent("Checking your YouTube account");
    expect(await screen.findByText("My Channel")).toBeInTheDocument();
    expect(f).toHaveBeenCalledWith("/api/youtube/connection", { method: "POST" });
    expect(replace).toHaveBeenCalledWith("/dashboard");
  });

  it("shows the server's clear message when finishing fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "YouTube access wasn't granted." }), { status: 403 })));
    render(<ConnectYoutube initial={none} finishing />);
    expect(await screen.findByRole("alert")).toHaveTextContent("YouTube access wasn't granted.");
    expect(screen.getByRole("button", { name: "Connect YouTube" })).toBeInTheDocument();
  });

  it("connected: shows the channel and needs a confirmation before disconnecting", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(none), { status: 200 }));
    vi.stubGlobal("fetch", f);
    render(<ConnectYoutube initial={some} />);
    expect(screen.getByText(/Connected as/)).toHaveTextContent("My Channel");
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(f).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Keep connected" }));
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    fireEvent.click(screen.getByRole("button", { name: /Yes, disconnect/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Connect YouTube" })).toBeInTheDocument());
    expect(f).toHaveBeenCalledWith("/api/youtube/connection", { method: "DELETE" });
  });
});
