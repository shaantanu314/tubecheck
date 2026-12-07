import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ value: { data: { user: { id: "u1", email: "ann@example.com" } }, isPending: false } as { data: unknown; isPending: boolean } }));
vi.mock("@/lib/auth-client", () => ({ authClient: { useSession: () => session.value } }));

import { ProWaitlist } from "./pro-waitlist";

const UC = "UCabcdefghijklmnopqrstuv";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  session.value = { data: { user: { id: "u1", email: "ann@example.com" } }, isPending: false };
});

function stub(joined = false, post: () => Response = () => new Response(JSON.stringify({ joined: true, created: true }), { status: 201 })) {
  const f = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === "POST" ? post() : new Response(JSON.stringify({ joined }), { status: 200 })));
  vi.stubGlobal("fetch", f);
  return f;
}

describe("ProWaitlist", () => {
  it("shows the account email, and the join button stays disabled until the consent box is ticked", async () => {
    stub();
    render(<ProWaitlist channelId={UC} />);
    expect(screen.getByText("ann@example.com")).toBeInTheDocument();
    const join = screen.getByRole("button", { name: "Join the waitlist" });
    expect(join).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(join).toBeEnabled();
  });

  it("posts only the channel and the consent (no email, no other personal data), then confirms", async () => {
    const f = stub();
    render(<ProWaitlist channelId={UC} />);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Join the waitlist" }));
    expect(await screen.findByText(/You.re on the Pro waitlist with ann@example.com/)).toBeInTheDocument();
    const post = f.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ channelId: UC, consent: true });
  });

  it("says so, without a form, when this user is already on the list", async () => {
    stub(true);
    render(<ProWaitlist channelId={UC} />);
    expect(await screen.findByText(/You.re on the Pro waitlist/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("shows the server's error and lets the user try again", async () => {
    stub(false, () => new Response(JSON.stringify({ error: "We couldn't reach the waitlist right now. Please try again." }), { status: 503 }));
    render(<ProWaitlist channelId={UC} />);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Join the waitlist" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn't reach the waitlist");
    await waitFor(() => expect(screen.getByRole("button", { name: "Join the waitlist" })).toBeEnabled());
  });

  it("asks signed-out visitors to sign in and makes no request", () => {
    session.value = { data: null, isPending: false };
    const f = stub();
    render(<ProWaitlist channelId={UC} />);
    expect(screen.getByRole("link", { name: "Sign in to join the Pro waitlist" })).toBeInTheDocument();
    expect(f).not.toHaveBeenCalled();
  });
});
