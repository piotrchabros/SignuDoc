import type { SourceDocumentFormat } from "@/lib/types/domain";

export type PickedDriveFile = {
  id: string;
  mimeType: string;
  name: string;
  sizeBytes: number | null;
};

export const DRIVE_PDF_MIME = "application/pdf";
export const DRIVE_GOOGLE_DOC_MIME = "application/vnd.google-apps.document";
export const DRIVE_WORD_MIMES = [
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
  "application/vnd.oasis.opendocument.text",
  "application/rtf",
  "text/rtf",
];

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const GAPI_SCRIPT_URL = "https://apis.google.com/js/api.js";
const GSI_SCRIPT_URL = "https://accounts.google.com/gsi/client";
// Refresh a little before Google says the token ends.
const TOKEN_EXPIRY_MARGIN_MS = 60 * 1000;

/** PDFs and Google Docs always; Word-type files when a Word format is accepted. */
export function driveMimeTypesFor(
  acceptedFormats: SourceDocumentFormat[],
): string[] {
  const mimeTypes = [DRIVE_PDF_MIME, DRIVE_GOOGLE_DOC_MIME];
  if (acceptedFormats.some((format) => format !== "pdf")) {
    mimeTypes.push(...DRIVE_WORD_MIMES);
  }
  return mimeTypes;
}

type TokenResponse = {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
};

type TokenClient = { requestAccessToken(options?: { prompt?: string }): void };

type PickerDoc = {
  id: string;
  mimeType: string;
  name: string;
  sizeBytes?: number | string;
};

type PickerResponse = { action: string; docs?: PickerDoc[] };

type PickerBuilder = {
  addView(view: unknown): PickerBuilder;
  enableFeature(feature: unknown): PickerBuilder;
  setMaxItems(max: number): PickerBuilder;
  setAppId(appId: string): PickerBuilder;
  setOAuthToken(token: string): PickerBuilder;
  setDeveloperKey(key: string): PickerBuilder;
  setOrigin(origin: string): PickerBuilder;
  setCallback(callback: (response: PickerResponse) => void): PickerBuilder;
  build(): { setVisible(visible: boolean): void };
};

type DocsView = {
  setMimeTypes(mimeTypes: string): DocsView;
  setIncludeFolders(include: boolean): DocsView;
};

type GooglePicker = {
  PickerBuilder: new () => PickerBuilder;
  DocsView: new (viewId: unknown) => DocsView;
  ViewId: { DOCS: unknown };
  Feature: { MULTISELECT_ENABLED: unknown };
  Action: { PICKED: string; CANCEL: string };
};

type GoogleGlobal = {
  accounts?: {
    oauth2?: {
      initTokenClient(config: {
        client_id: string;
        scope: string;
        callback: (response: TokenResponse) => void;
        error_callback?: (error: { type?: string; message?: string }) => void;
      }): TokenClient;
    };
  };
  picker?: GooglePicker;
};

type GapiGlobal = {
  load(
    api: string,
    options: { callback: () => void; onerror?: () => void },
  ): void;
};

type GoogleWindow = Window & { gapi?: GapiGlobal; google?: GoogleGlobal };

function googleWindow(): GoogleWindow {
  return window as GoogleWindow;
}

function injectScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error("Google Drive could not be loaded."));
    };
    document.head.appendChild(script);
  });
}

let scriptsPromise: Promise<void> | null = null;

/** Loads the Google API and sign-in scripts, and the Picker, once. */
export function loadGooglePickerScripts(): Promise<void> {
  if (!scriptsPromise) {
    scriptsPromise = Promise.all([
      injectScript(GAPI_SCRIPT_URL),
      injectScript(GSI_SCRIPT_URL),
    ])
      .then(
        () =>
          new Promise<void>((resolve, reject) => {
            const gapi = googleWindow().gapi;
            if (!gapi) {
              reject(new Error("Google Drive could not be loaded."));
              return;
            }
            gapi.load("picker", {
              callback: () => resolve(),
              onerror: () =>
                reject(new Error("Google Drive could not be loaded.")),
            });
          }),
      )
      .catch((error: unknown) => {
        // Let a later click try again.
        scriptsPromise = null;
        throw error;
      });
  }
  return scriptsPromise;
}

// Kept in memory only, never in storage.
let cachedToken: { clientId: string; token: string; expiresAt: number } | null =
  null;

/** Asks Google for a Drive access token (drive.file) for this person. */
export async function requestDriveAccessToken(
  clientId: string,
): Promise<string> {
  if (
    cachedToken &&
    cachedToken.clientId === clientId &&
    cachedToken.expiresAt > Date.now()
  ) {
    return cachedToken.token;
  }
  await loadGooglePickerScripts();
  const oauth2 = googleWindow().google?.accounts?.oauth2;
  if (!oauth2) throw new Error("Google sign-in could not be loaded.");
  return new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(
            new Error(
              response.error_description ??
                response.error ??
                "Google did not give access to Drive.",
            ),
          );
          return;
        }
        const seconds = Number(response.expires_in);
        cachedToken = {
          clientId,
          token: response.access_token,
          expiresAt:
            Date.now() +
            (Number.isFinite(seconds) ? seconds * 1000 : 0) -
            TOKEN_EXPIRY_MARGIN_MS,
        };
        resolve(response.access_token);
      },
      error_callback: (error) => {
        reject(
          new Error(
            error.type === "popup_closed"
              ? "The Google sign-in window was closed."
              : (error.message ?? "Google did not give access to Drive."),
          ),
        );
      },
    });
    client.requestAccessToken({ prompt: "" });
  });
}

/** Shows the Drive picker. Resolves with no files when it is cancelled. */
export async function pickDriveFiles(opts: {
  apiKey: string;
  appId: string;
  token: string;
  mimeTypes: string[];
  maxFiles: number;
}): Promise<PickedDriveFile[]> {
  await loadGooglePickerScripts();
  const picker = googleWindow().google?.picker;
  if (!picker) throw new Error("Google Drive could not be loaded.");
  return new Promise<PickedDriveFile[]>((resolve) => {
    const view = new picker.DocsView(picker.ViewId.DOCS)
      .setMimeTypes(opts.mimeTypes.join(","))
      .setIncludeFolders(true);
    new picker.PickerBuilder()
      .addView(view)
      .enableFeature(picker.Feature.MULTISELECT_ENABLED)
      .setMaxItems(opts.maxFiles)
      .setAppId(opts.appId)
      .setOAuthToken(opts.token)
      .setDeveloperKey(opts.apiKey)
      .setOrigin(window.location.origin)
      .setCallback((response) => {
        if (response.action === picker.Action.PICKED) {
          resolve(
            (response.docs ?? []).map((doc) => {
              const size = Number(doc.sizeBytes);
              return {
                id: doc.id,
                mimeType: doc.mimeType,
                name: doc.name,
                sizeBytes:
                  doc.sizeBytes !== undefined && Number.isFinite(size)
                    ? size
                    : null,
              };
            }),
          );
        } else if (response.action === picker.Action.CANCEL) {
          resolve([]);
        }
      })
      .build()
      .setVisible(true);
  });
}
