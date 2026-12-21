import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import PrivacyPage, { metadata } from "./page";
import { STORED_DATA, NO_SALE_OR_SHARING_STATEMENT } from "@/lib/privacy";
import {
  DISCONNECT_YOUTUBE_EXPLANATION,
  DELETE_SAVED_CHANNELS_EXPLANATION,
  YOUTUBE_API_SERVICES_STATEMENT,
  YOUTUBE_TERMS_URL,
  GOOGLE_PRIVACY_POLICY_URL,
} from "@/lib/privacyControls";

afterEach(cleanup);

describe("/privacy", () => {
  it("renders a privacy policy heading", () => {
    render(<PrivacyPage />);
    expect(screen.getByRole("heading", { level: 1, name: /privacy policy/i })).toBeInTheDocument();
  });

  it("lists all seven stored-data items from the disclosure module", () => {
    render(<PrivacyPage />);
    expect(STORED_DATA).toHaveLength(7);
    for (const entry of STORED_DATA) {
      expect(screen.getByText(entry.label)).toBeInTheDocument();
      expect(screen.getByText(new RegExp(entry.details.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeInTheDocument();
    }
  });

  it("states that nothing is sold or shared", () => {
    render(<PrivacyPage />);
    expect(screen.getByText(NO_SALE_OR_SHARING_STATEMENT)).toBeInTheDocument();
  });

  it("explains Disconnect YouTube and deleting saved channels", () => {
    render(<PrivacyPage />);
    expect(screen.getByText(new RegExp(DISCONNECT_YOUTUBE_EXPLANATION.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(DELETE_SAVED_CHANNELS_EXPLANATION.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeInTheDocument();
  });

  it("states use of YouTube API Services", () => {
    render(<PrivacyPage />);
    expect(screen.getByText(new RegExp(YOUTUBE_API_SERVICES_STATEMENT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeInTheDocument();
  });

  it("links to YouTube's Terms of Service", () => {
    render(<PrivacyPage />);
    const link = screen.getByRole("link", { name: /YouTube.s Terms of Service/i });
    expect(link).toHaveAttribute("href", YOUTUBE_TERMS_URL);
  });

  it("links to Google's Privacy Policy", () => {
    render(<PrivacyPage />);
    const link = screen.getByRole("link", { name: /Google.s Privacy Policy/i });
    expect(link).toHaveAttribute("href", GOOGLE_PRIVACY_POLICY_URL);
  });

  it("exports metadata with a non-empty title and description", () => {
    expect(String(metadata.title).trim().length).toBeGreaterThan(0);
    expect(metadata.description.trim().length).toBeGreaterThan(0);
  });
});
