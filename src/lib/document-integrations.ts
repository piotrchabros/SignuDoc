// Runtime reads of the optional document integrations (Word conversion,
// Google Drive). No Node-only imports and no database, so src/proxy.ts can
// import it. Read at request time, never baked into the client bundle.
import {
  MAX_SOURCE_FILES_PER_ENVELOPE,
  MAX_UPLOAD_SIZE_BYTES,
  sourceDocumentFormats,
  type SourceDocumentFormat,
} from "./types/domain.ts";

export type EnvSource = Readonly<Record<string, string | undefined>>;

const DEFAULT_GOTENBERG_TIMEOUT_MS = 60_000;
const DEFAULT_GOOGLE_DRIVE_API_URL = "https://www.googleapis.com";
const DEFAULT_GOOGLE_TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo";

// Same rule as readEnv in utils/env.ts: blank and copied-from-.env.example
// placeholder values count as not set.
function readSetting(env: EnvSource, name: string): string | null {
  const value = env[name]?.trim() ?? "";

  if (value.length === 0 || value.toLowerCase().startsWith("replace-with-")) {
    return null;
  }

  return value;
}

function stripTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, "");
}

export type GotenbergConfig = {
  url: string;
  username: string | null;
  password: string | null;
  timeoutMs: number;
};

export function readGotenbergConfig(
  env: EnvSource = process.env,
): GotenbergConfig | null {
  const url = readSetting(env, "GOTENBERG_URL");

  if (!url) {
    return null;
  }

  const timeout = Number(readSetting(env, "GOTENBERG_TIMEOUT_MS"));

  return {
    password: readSetting(env, "GOTENBERG_PASSWORD"),
    timeoutMs:
      Number.isInteger(timeout) && timeout > 0
        ? timeout
        : DEFAULT_GOTENBERG_TIMEOUT_MS,
    url: stripTrailingSlashes(url),
    username: readSetting(env, "GOTENBERG_USERNAME"),
  };
}

export function wordConversionEnabled(env: EnvSource = process.env): boolean {
  return readGotenbergConfig(env) !== null;
}

export type GoogleDriveClientConfig = {
  apiKey: string;
  appId: string;
  clientId: string;
};

export function readGoogleDriveClientConfig(
  env: EnvSource = process.env,
): GoogleDriveClientConfig | null {
  const apiKey = readSetting(env, "GOOGLE_API_KEY");
  const appId = readSetting(env, "GOOGLE_APP_ID");
  const clientId = readSetting(env, "GOOGLE_CLIENT_ID");

  if (!apiKey || !appId || !clientId) {
    return null;
  }

  return { apiKey, appId, clientId };
}

export function googleDriveApiBaseUrl(env: EnvSource = process.env): string {
  return stripTrailingSlashes(
    readSetting(env, "GOOGLE_DRIVE_API_URL") ?? DEFAULT_GOOGLE_DRIVE_API_URL,
  );
}

export function googleTokenInfoUrl(env: EnvSource = process.env): string {
  return stripTrailingSlashes(
    readSetting(env, "GOOGLE_TOKENINFO_URL") ?? DEFAULT_GOOGLE_TOKENINFO_URL,
  );
}

export function acceptedSourceFormats(
  env: EnvSource = process.env,
): SourceDocumentFormat[] {
  return wordConversionEnabled(env) ? [...sourceDocumentFormats] : ["pdf"];
}

export type UploadCapabilities = {
  acceptedFormats: SourceDocumentFormat[];
  directUploadPrefix: string | null;
  googleDrive: GoogleDriveClientConfig | null;
  maxFileBytes: number;
  maxFiles: number;
};

export function readUploadCapabilities(
  directUploadPrefix: string | null,
  env: EnvSource = process.env,
): UploadCapabilities {
  return {
    acceptedFormats: acceptedSourceFormats(env),
    directUploadPrefix,
    googleDrive: readGoogleDriveClientConfig(env),
    maxFileBytes: MAX_UPLOAD_SIZE_BYTES,
    maxFiles: MAX_SOURCE_FILES_PER_ENVELOPE,
  };
}
