import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ProfileLabelPanel } from "./profile-label-panel";

afterEach(cleanup);

function answer(q: string, yes: boolean) {
  const group = screen.getByRole("group", { name: q });
  fireEvent.click(group.querySelectorAll<HTMLInputElement>("input")[yes ? 0 : 1]);
}
const Q1 = "Does the profile show an AI-generated person presented as a person?";
const Q2 = "Do you appear as yourself and only use AI tools?";

describe("<ProfileLabelPanel />", () => {
  it("shows the two questions and no result until both are answered", () => {
    render(<ProfileLabelPanel />);
    expect(screen.getByRole("heading", { name: "Does my account need the AI-generated profile label?" })).toBeInTheDocument();
    answer(Q1, true);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("label needed: where to switch it on, Account Status, appeal and the Facebook Page label", () => {
    render(<ProfileLabelPanel />);
    answer(Q1, true);
    answer(Q2, false);
    expect(screen.getByRole("status")).toHaveTextContent("Result: label needed.");
    expect(screen.getByText(/Instagram → Edit profile → toggle “AI-generated profile”/)).toBeInTheDocument();
    expect(screen.getAllByText(/Account Status/).length).toBeGreaterThan(0);
    expect(screen.getByText(/You can appeal a limit/)).toBeInTheDocument();
    expect(screen.getByText(/“AI-generated Page” label for Pages/)).toBeInTheDocument();
    expect(screen.getByRole("status")).not.toHaveTextContent(/restore|reinstat/i);
  });

  it("not needed (AI tools only): says so and doesn't list the steps", () => {
    render(<ProfileLabelPanel />);
    answer(Q1, false);
    answer(Q2, true);
    expect(screen.getByRole("status")).toHaveTextContent("Result: not needed (AI tools only).");
    expect(screen.queryByText(/Edit profile/)).toBeNull();
  });

  it("unclear: asks the creator to describe an AI avatar or host", () => {
    render(<ProfileLabelPanel />);
    answer(Q1, true);
    answer(Q2, true);
    expect(screen.getByRole("status")).toHaveTextContent("Result: unclear (describe: AI avatar/host).");
    expect(screen.getByText(/Edit profile/)).toBeInTheDocument();
  });

  it("lists the pre-publish notice and camera label as reported, and never suggests removing metadata", () => {
    const { container } = render(<ProfileLabelPanel />);
    expect(screen.getByText(/Reported by TechCrunch, no rules published: Instagram will warn before posting/)).toBeInTheDocument();
    expect(screen.getByText(/Captured with a camera/)).toBeInTheDocument();
    answer(Q1, true);
    answer(Q2, false);
    expect(container.textContent).not.toMatch(/\b(strip|scrub|erase|remove (the )?metadata|hide (the )?(metadata|signals?))\b/i);
  });
});
