import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let session: { data: { user: Record<string, unknown> } | null; isPending: boolean };
const signOut = vi.fn(async () => ({}));
vi.mock("@/lib/auth-client", () => ({ authClient: { useSession: () => session, signOut: () => signOut() } }));

import { SiteHeader } from "./site-header";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));

beforeEach(() => {
  signOut.mockClear();
  push.mockClear();
  refresh.mockClear();
});
afterEach(cleanup);

describe("header account control", () => {
  it("shows nothing while the session loads", () => {
    session = { data: null, isPending: true };
    render(<SiteHeader />);
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Account menu" })).toBeNull();
  });

  it("shows Sign in when signed out, on desktop and in the mobile menu", () => {
    session = { data: null, isPending: false };
    render(<SiteHeader />);
    expect(screen.getByRole("navigation", { name: "Main" }).querySelector('a[href="/sign-in"]')).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /open menu/i }));
    expect(screen.getByRole("navigation", { name: "Mobile" }).querySelector('a[href="/sign-in"]')).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Account menu" })).toBeNull();
  });

  it("shows an avatar menu with Dashboard and Sign out when signed in", async () => {
    session = { data: { user: { name: "Ada", email: "ada@example.com", image: null } }, isPending: false };
    render(<SiteHeader />);
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    const button = screen.getByRole("button", { name: "Account menu" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveTextContent("A");
    fireEvent.click(button);
    expect(screen.getByRole("menuitem", { name: "Dashboard" })).toHaveAttribute("href", "/dashboard");
    expect(screen.getByText("ada@example.com")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/"));
    expect(signOut).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });

  it("closes the menu with Escape and shows the profile picture when there is one", () => {
    session = { data: { user: { name: "Ada", email: "a@b.co", image: "https://lh3.googleusercontent.com/x" } }, isPending: false };
    const { container } = render(<SiteHeader />);
    expect(container.querySelector('img[src="https://lh3.googleusercontent.com/x"]')).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
