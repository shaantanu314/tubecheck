import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const signInEmail = vi.fn();
const signUpEmail = vi.fn();
const signInSocial = vi.fn();
vi.mock("@/lib/auth-client", () => ({
  authClient: { signIn: { email: (...a: unknown[]) => signInEmail(...a), social: (...a: unknown[]) => signInSocial(...a) }, signUp: { email: (...a: unknown[]) => signUpEmail(...a) } },
}));

import { AuthForm } from "./auth-form";

const assign = vi.fn();
beforeEach(() => {
  signInEmail.mockReset();
  signUpEmail.mockReset();
  signInSocial.mockReset();
  assign.mockReset();
  vi.stubGlobal("location", { ...window.location, assign });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("<AuthForm mode='sign-in'>", () => {
  it("validates before calling the server", () => {
    render(<AuthForm mode="sign-in" next="/dashboard" />);
    type("Email", "nope");
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(screen.getByText("Enter your password.")).toBeInTheDocument();
    expect(signInEmail).not.toHaveBeenCalled();
  });

  it("signs in and goes to the next page", async () => {
    signInEmail.mockResolvedValue({ data: {}, error: null });
    render(<AuthForm mode="sign-in" next="/dashboard/abc" />);
    type("Email", "Ada@Example.com");
    type("Password", "correct horse");
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/dashboard/abc"));
    expect(signInEmail).toHaveBeenCalledWith({ email: "ada@example.com", password: "correct horse" });
  });

  it("shows a friendly error for wrong credentials and stays on the page", async () => {
    signInEmail.mockResolvedValue({ data: null, error: { status: 401, message: "Invalid email or password" } });
    render(<AuthForm mode="sign-in" next="/dashboard" />);
    type("Email", "ada@example.com");
    type("Password", "bad");
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("don't match");
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  });

  it("says to contact support for a forgotten password and links to sign-up", () => {
    render(<AuthForm mode="sign-in" next="/dashboard" />);
    expect(screen.getByText(/contact support/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create an account" })).toHaveAttribute("href", "/sign-up");
  });

  it("starts Google sign-in with the destination, and reports when it is unavailable", async () => {
    signInSocial.mockResolvedValue({ data: null, error: { message: "provider not found" } });
    render(<AuthForm mode="sign-in" next="/dashboard/abc" />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(signInSocial).toHaveBeenCalledWith({ provider: "google", callbackURL: "/dashboard/abc" });
    expect(await screen.findByRole("alert")).toHaveTextContent("Google sign-in isn't available");
  });
});

describe("<AuthForm mode='sign-up'>", () => {
  it("requires a name and an 8+ character password", () => {
    render(<AuthForm mode="sign-up" next="/dashboard" />);
    type("Email", "ada@example.com");
    type("Password", "short");
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByText("Enter your name.")).toBeInTheDocument();
    expect(screen.getByText("Use at least 8 characters.")).toBeInTheDocument();
    expect(signUpEmail).not.toHaveBeenCalled();
  });

  it("creates the account and continues, carrying next to the other form's link", async () => {
    signUpEmail.mockResolvedValue({ data: {}, error: null });
    render(<AuthForm mode="sign-up" next="/check" />);
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in?next=%2Fcheck");
    type("Name", "Ada");
    type("Email", "ada@example.com");
    type("Password", "correct horse");
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/check"));
    expect(signUpEmail).toHaveBeenCalledWith({ name: "Ada", email: "ada@example.com", password: "correct horse" });
  });

  it("explains a duplicate email", async () => {
    signUpEmail.mockResolvedValue({ data: null, error: { status: 422, message: "User already exists" } });
    render(<AuthForm mode="sign-up" next="/dashboard" />);
    type("Name", "Ada");
    type("Email", "ada@example.com");
    type("Password", "correct horse");
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
  });
});
