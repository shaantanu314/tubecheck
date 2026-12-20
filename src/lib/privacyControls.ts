/**
 * Plain-English privacy controls and the YouTube API Services disclosure shown on the privacy page.
 * Safe to import from the browser (no secrets, no server code). The wording describes what the app's
 * disconnect and channel-delete actions actually do; keep it in step if those actions change.
 */

export const DISCONNECT_YOUTUBE_EXPLANATION =
  "Disconnecting YouTube revokes Tube Check's Google access token and deletes the stored tokens, saved channel list, cached transcripts and cached watch time. Your Tube Check sign-in and any scans you saved stay, and you can reconnect at any time.";

export const DELETE_SAVED_CHANNELS_EXPLANATION =
  "Deleting a saved channel removes that channel, its saved scans and their to-do items from your account. It does not disconnect YouTube or revoke access; use Disconnect YouTube for that.";

export const YOUTUBE_API_SERVICES_STATEMENT =
  "Tube Check uses YouTube API Services to list the channels you own, read video and caption data, and read watch-time analytics for channels you connect. By using Tube Check with YouTube, you agree to YouTube's Terms of Service and Google's Privacy Policy.";

export const YOUTUBE_TERMS_URL = "https://www.youtube.com/t/terms";

export const GOOGLE_PRIVACY_POLICY_URL = "https://policies.google.com/privacy";
