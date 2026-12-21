/**
 * Stored-data disclosure content for the privacy page. Pure TypeScript.
 *
 * Lists exactly the seven categories of data TubeCheck stores, and the statement that nothing is sold or shared.
 */

export type StoredDataId =
  | "account-email"
  | "saved-scans"
  | "action-items"
  | "waitlist"
  | "oauth-tokens"
  | "captions"
  | "watch-time-cache";

export type StoredDataEntry = {
  id: StoredDataId;
  label: string;
  details: string;
};

export const STORED_DATA: readonly StoredDataEntry[] = [
  {
    id: "account-email",
    label: "Account email",
    details: "The email address you sign up and sign in with, kept with your TubeCheck account.",
  },
  {
    id: "saved-scans",
    label: "Saved scans",
    details: "The channel, video and report data from the scans you choose to save, including scores, signals and evidence.",
  },
  {
    id: "action-items",
    label: "Action items",
    details: "The action items from your saved scans, with each item's status (to do, done, won't fix) and any notes you add.",
  },
  {
    id: "waitlist",
    label: "Waitlist email and consent",
    details: "Your account email, the channel you were viewing and the time you agreed to join the Pro waitlist.",
  },
  {
    id: "oauth-tokens",
    label: "Encrypted OAuth tokens",
    details:
      "The Google access and refresh tokens from connecting your YouTube account, stored encrypted on the server and never sent to your browser.",
  },
  {
    id: "captions",
    label: "Caption text of your own videos",
    details: "Transcripts downloaded from the caption tracks of videos on a channel you own, cached for your account.",
  },
  {
    id: "watch-time-cache",
    label: "Watch-time cache",
    details:
      "Per-video watch time from YouTube Analytics for a channel you own, cached for up to 24 hours and deleted when you disconnect YouTube.",
  },
];

export const NO_SALE_OR_SHARING_STATEMENT = "TubeCheck does not sell your data or share it with anyone.";
