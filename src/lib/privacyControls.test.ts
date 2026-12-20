import { describe, expect, it } from "vitest";
import {
  DELETE_SAVED_CHANNELS_EXPLANATION,
  DISCONNECT_YOUTUBE_EXPLANATION,
  GOOGLE_PRIVACY_POLICY_URL,
  YOUTUBE_API_SERVICES_STATEMENT,
  YOUTUBE_TERMS_URL,
} from "./privacyControls";

describe("privacyControls", () => {
  it("exports a Disconnect YouTube explanation", () => {
    expect(DISCONNECT_YOUTUBE_EXPLANATION).toMatch(/disconnect/i);
    expect(DISCONNECT_YOUTUBE_EXPLANATION).toMatch(/revoke/i);
    expect(DISCONNECT_YOUTUBE_EXPLANATION).toMatch(/delete/i);
  });

  it("exports a delete-saved-channels explanation", () => {
    expect(DELETE_SAVED_CHANNELS_EXPLANATION).toMatch(/delet/i);
    expect(DELETE_SAVED_CHANNELS_EXPLANATION).toMatch(/saved channel/i);
    expect(DELETE_SAVED_CHANNELS_EXPLANATION).toMatch(/scan/i);
  });

  it("exports a YouTube API Services usage statement", () => {
    expect(YOUTUBE_API_SERVICES_STATEMENT).toMatch(/YouTube API Services/);
    expect(YOUTUBE_API_SERVICES_STATEMENT).toMatch(/Terms of Service/);
    expect(YOUTUBE_API_SERVICES_STATEMENT).toMatch(/Privacy Policy/);
  });

  it("exports YouTube's official Terms of Service URL", () => {
    expect(YOUTUBE_TERMS_URL).toBe("https://www.youtube.com/t/terms");
  });

  it("exports Google's official Privacy Policy URL", () => {
    expect(GOOGLE_PRIVACY_POLICY_URL).toBe("https://policies.google.com/privacy");
  });
});
