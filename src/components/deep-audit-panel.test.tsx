import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Candidate } from "@/lib/deepAudit";

vi.mock("@/lib/auth-client", () => ({ authClient: { useSession: () => ({ data: null, isPending: false }) } }));

import { DeepAuditPanel } from "./deep-audit-panel";

afterEach(cleanup);

const list: Candidate[] = Array.from({ length: 8 }, (_, i) => ({
  videoId: `video${String(i).padStart(6, "0")}`,
  title: `Video ${i}`,
  score: 80 - i * 5,
  level: "high",
  viewCount: 100,
  inReviewerSet: true,
}));
const id = (n: number) => list[n].videoId;

function Harness({ initial, onChange }: { initial: string[]; onChange?: (s: string[]) => void }) {
  const [sel, setSel] = useState(initial);
  return (
    <DeepAuditPanel
      channelId="UCabcdefghijklmnopqrstuv"
      candidates={list}
      selection={sel}
      onChange={(n) => {
        setSel(n);
        onChange?.(n);
      }}
    />
  );
}

const box = (title: string) => screen.getByRole("checkbox", { name: title });

describe("DeepAuditPanel", () => {
  it("explains the free deep audit and shows how many videos are selected", () => {
    render(<Harness initial={[id(0), id(1), id(2), id(3), id(4)]} />);
    expect(screen.getByRole("heading", { name: "Your free deep audit" })).toBeInTheDocument();
    expect(screen.getByText(/5 videos per channel/)).toBeInTheDocument();
    expect(screen.getByText("5 of 5 selected")).toBeInTheDocument();
    expect(box("Video 0")).toBeChecked();
    expect(box("Video 5")).not.toBeChecked();
    expect(screen.getByRole("link", { name: "See pricing" })).toHaveAttribute("href", "/pricing");
  });

  it("lets the creator swap: untick one, tick another", () => {
    const onChange = vi.fn();
    render(<Harness initial={[id(0), id(1), id(2), id(3), id(4)]} onChange={onChange} />);
    fireEvent.click(box("Video 1"));
    expect(screen.getByText("4 of 5 selected")).toBeInTheDocument();
    fireEvent.click(box("Video 6"));
    expect(screen.getByText("5 of 5 selected")).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith([id(0), id(2), id(3), id(4), id(6)]);
  });

  it("refuses a 6th video with a message and keeps the selection", () => {
    const onChange = vi.fn();
    render(<Harness initial={[id(0), id(1), id(2), id(3), id(4)]} onChange={onChange} />);
    fireEvent.click(box("Video 6"));
    expect(screen.getByRole("alert")).toHaveTextContent(/covers 5 videos/);
    expect(box("Video 6")).not.toBeChecked();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("resets to the suggested 5", () => {
    render(<Harness initial={[id(7)]} />);
    fireEvent.click(screen.getByRole("button", { name: /Reset to the suggested 5/ }));
    expect(screen.getByText("5 of 5 selected")).toBeInTheDocument();
    expect(box("Video 0")).toBeChecked();
    expect(box("Video 7")).not.toBeChecked();
    expect(within(screen.getByRole("list", { name: "Videos for the deep audit" })).getAllByRole("checkbox").filter((c) => (c as HTMLInputElement).checked)).toHaveLength(5);
  });

  it("invites signed-out visitors to sign in for the waitlist", () => {
    render(<Harness initial={[]} />);
    expect(screen.getByRole("link", { name: "Sign in to join the Pro waitlist" })).toHaveAttribute("href", "/sign-in?next=%2Fcheck");
  });
});
