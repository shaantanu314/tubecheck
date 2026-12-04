import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SiteHeader, navLinks } from "./site-header";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));
vi.mock("@/lib/auth-client", () => ({ authClient: { useSession: () => ({ data: null, isPending: false }), signOut: async () => ({}) } }));

afterEach(cleanup);

describe("<SiteHeader />", () => {
  it("renders a banner landmark, skip link, logo link and nav links", () => {
    render(<SiteHeader />);
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /skip to content/i })).toHaveAttribute("href", "#content");
    expect(screen.getByRole("link", { name: /tube check home/i })).toHaveAttribute("href", "/");
    const main = screen.getByRole("navigation", { name: "Main" });
    for (const l of navLinks) {
      expect(main.querySelector(`a[href="${l.href}"]`)).not.toBeNull();
    }
    expect(main.querySelector('a[href="/check"]')).not.toBeNull();
  });

  it("mobile menu button toggles aria-expanded and the menu", () => {
    render(<SiteHeader />);
    const btn = screen.getByRole("button", { name: /open menu/i });
    expect(btn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("navigation", { name: "Mobile" })).toBeNull();

    fireEvent.click(btn);
    const open = screen.getByRole("button", { name: /close menu/i });
    expect(open).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("navigation", { name: "Mobile" })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("button", { name: /open menu/i })).toHaveAttribute("aria-expanded", "false");
  });

  it("closes the menu when a link is chosen", () => {
    render(<SiteHeader />);
    fireEvent.click(screen.getByRole("button", { name: /open menu/i }));
    const mobile = screen.getByRole("navigation", { name: "Mobile" });
    fireEvent.click(mobile.querySelector('a[href="/#faq"]')!);
    expect(screen.getByRole("button", { name: /open menu/i })).toHaveAttribute("aria-expanded", "false");
  });
});
