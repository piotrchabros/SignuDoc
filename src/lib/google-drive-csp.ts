// Content-Security-Policy additions for the Google Drive picker. Imported by
// src/proxy.ts, so it stays free of Node-only imports.
import { readGoogleDriveClientConfig } from "./document-integrations.ts";

// The Google Drive picker on the upload page. Active only where the page
// uses it and only when the install has Drive credentials. No COOP header is
// set anywhere in this app, so the Google sign-in popup is not blocked.
// https://developers.google.com/drive/picker/guides/overview
export type GoogleDriveSources = {
  connect: string[];
  frame: string[];
  script: string[];
  style: string[];
};

export function resolveGoogleDriveSources(
  pathname: string,
): GoogleDriveSources | null {
  if (pathname !== "/envelopes/new" || !readGoogleDriveClientConfig()) {
    return null;
  }

  return {
    // apis.google.com serves the Picker script (gapi); accounts.google.com
    // serves Google Identity Services, which opens the consent popup.
    script: [
      "https://apis.google.com",
      "https://accounts.google.com/gsi/client",
    ],
    // The Picker renders in a docs.google.com frame, which talks to
    // content.googleapis.com; Identity Services may use an accounts frame.
    frame: [
      "https://docs.google.com",
      "https://accounts.google.com",
      "https://content.googleapis.com",
    ],
    connect: ["https://accounts.google.com/gsi/", "https://apis.google.com"],
    // Identity Services loads its button styles from here.
    style: ["https://accounts.google.com/gsi/style"],
  };
}
