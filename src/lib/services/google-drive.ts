// Imports one file from the user's Google Drive with the short-lived access
// token the browser got from Google. The token is checked with Google first
// (it must be ours and limited to drive.file), then used for the download and
// dropped. It is only ever sent to Google, never stored, logged or put into
// an error message.
import {
  googleDriveApiBaseUrl,
  googleTokenInfoUrl,
} from "../document-integrations.ts";
import { truncateToWholeCharacters } from "../text-truncate.ts";
import { MAX_UPLOAD_SIZE_BYTES } from "../types/domain.ts";

export const GOOGLE_DRIVE_FILE_ID_PATTERN = /^[A-Za-z0-9_-]{10,256}$/;
export const GOOGLE_DOC_MIME = "application/vnd.google-apps.document";

const PDF_MIME = "application/pdf";
const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const GOOGLE_REQUEST_TIMEOUT_MS = 30_000;
const MAX_JSON_RESPONSE_BYTES = 64 * 1024;
const MAX_FILENAME_LENGTH = 120;

// Word-like formats Gotenberg converts, with the extension a file of that
// type must end in.
const WORD_MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  "application/msword": ".doc",
  "application/rtf": ".rtf",
  "application/vnd.oasis.opendocument.text": ".odt",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    ".docx",
  "text/rtf": ".rtf",
};

const UNAVAILABLE_MESSAGE = "That file is no longer available in Google Drive.";
const UNREACHABLE_MESSAGE =
  "Google Drive couldn't be reached. Try again in a moment.";
const NOT_AUTHORIZED_MESSAGE =
  "Google Drive access wasn't granted. Sign in to Google again and retry.";
const TOO_LARGE_MESSAGE = "This file is larger than 20 MB.";

export class GoogleDriveImportError extends Error {
  readonly statusCode: 400 | 403 | 404 | 413 | 502;

  constructor(statusCode: 400 | 403 | 404 | 413 | 502, message: string) {
    super(message);
    this.name = "GoogleDriveImportError";
    this.statusCode = statusCode;
  }
}

export type DriveDownload = {
  body: Uint8Array;
  contentType: string;
  driveMimeType: string;
  filename: string;
};

type DownloadDriveFileInput = {
  accessToken: string;
  allowWord: boolean;
  clientId: string;
  fileId: string;
};

type DownloadDriveFileDeps = {
  baseUrl?: string;
  fetch?: typeof fetch;
  tokenInfoUrl?: string;
};

type DriveFileMetadata = {
  mimeType: string;
  name: string;
  size: number | null;
};

// Reads a response body, giving up as soon as it is larger than the limit.
async function readCappedBody(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const declaredLength = Number(response.headers.get("content-length"));

  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }

  if (!response.body) {
    return new Uint8Array();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    total += value.byteLength;

    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }

    chunks.push(value);
  }

  const body = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return body;
}

async function readJsonObject(
  response: Response,
): Promise<Record<string, unknown> | null> {
  try {
    const body = await readCappedBody(response, MAX_JSON_RESPONSE_BYTES);

    if (!body) {
      return null;
    }

    const parsed: unknown = JSON.parse(new TextDecoder().decode(body));

    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function discardBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

// Network failures and timeouts carry no detail worth passing on; the request
// URL never holds the token, but the cause is dropped all the same.
async function requestGoogle(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetchImpl(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new GoogleDriveImportError(502, UNREACHABLE_MESSAGE);
  }
}

async function verifyAccessToken(
  fetchImpl: typeof fetch,
  tokenInfoUrl: string,
  accessToken: string,
  clientId: string,
): Promise<void> {
  // POST keeps the token out of the URL, where proxies might log it.
  const response = await requestGoogle(fetchImpl, tokenInfoUrl, {
    body: new URLSearchParams({ access_token: accessToken }),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    method: "POST",
  });

  if (response.status >= 500) {
    await discardBody(response);
    throw new GoogleDriveImportError(502, UNREACHABLE_MESSAGE);
  }

  if (!response.ok) {
    await discardBody(response);
    throw new GoogleDriveImportError(403, NOT_AUTHORIZED_MESSAGE);
  }

  const info = await readJsonObject(response);

  if (!info) {
    throw new GoogleDriveImportError(502, UNREACHABLE_MESSAGE);
  }

  const issuedToUs = info.aud === clientId || info.azp === clientId;
  const scopes = typeof info.scope === "string" ? info.scope.split(/\s+/) : [];

  if (!issuedToUs || !scopes.includes(DRIVE_FILE_SCOPE)) {
    throw new GoogleDriveImportError(403, NOT_AUTHORIZED_MESSAGE);
  }
}

// Drive answers 404 for files the token can't see and 403 for files it may
// no longer read; both mean the picked file is gone as far as we can tell.
async function assertDriveResponseOk(response: Response): Promise<void> {
  if (response.ok) {
    return;
  }

  await discardBody(response);

  if (response.status === 404 || response.status === 403) {
    throw new GoogleDriveImportError(404, UNAVAILABLE_MESSAGE);
  }

  if (response.status === 401) {
    throw new GoogleDriveImportError(403, NOT_AUTHORIZED_MESSAGE);
  }

  throw new GoogleDriveImportError(502, UNREACHABLE_MESSAGE);
}

async function readDriveMetadata(
  response: Response,
): Promise<DriveFileMetadata> {
  const metadata = await readJsonObject(response);

  if (!metadata || typeof metadata.mimeType !== "string") {
    throw new GoogleDriveImportError(502, UNREACHABLE_MESSAGE);
  }

  const size =
    typeof metadata.size === "string" || typeof metadata.size === "number"
      ? Number(metadata.size)
      : null;

  return {
    mimeType: metadata.mimeType,
    name: typeof metadata.name === "string" ? metadata.name : "",
    size: size !== null && Number.isFinite(size) ? size : null,
  };
}

function isAllowedMimeType(mimeType: string, allowWord: boolean): boolean {
  return (
    mimeType === PDF_MIME ||
    mimeType === GOOGLE_DOC_MIME ||
    (allowWord && Object.hasOwn(WORD_MIME_EXTENSIONS, mimeType))
  );
}

function sanitizeDriveFilename(name: string): string {
  const cleaned = name
    .toWellFormed()
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");

  return (
    truncateToWholeCharacters(cleaned, MAX_FILENAME_LENGTH)
      .trimEnd()
      .replace(/\.+$/g, "") || "document"
  );
}

function withExtension(name: string, extension: string): string {
  return name.toLowerCase().endsWith(extension) ? name : `${name}${extension}`;
}

function buildFilename(name: string, mimeType: string): string {
  const safeName = sanitizeDriveFilename(name);

  if (mimeType === GOOGLE_DOC_MIME) {
    return `${safeName}.pdf`;
  }

  return withExtension(safeName, WORD_MIME_EXTENSIONS[mimeType] ?? ".pdf");
}

export async function downloadDriveFile(
  input: DownloadDriveFileInput,
  deps: DownloadDriveFileDeps = {},
): Promise<DriveDownload> {
  if (!GOOGLE_DRIVE_FILE_ID_PATTERN.test(input.fileId)) {
    throw new GoogleDriveImportError(
      400,
      "That Google Drive file isn't valid.",
    );
  }

  const fetchImpl = deps.fetch ?? fetch;
  const baseUrl = (deps.baseUrl ?? googleDriveApiBaseUrl()).replace(/\/+$/, "");
  const tokenInfoUrl = deps.tokenInfoUrl ?? googleTokenInfoUrl();
  const authorization = { Authorization: `Bearer ${input.accessToken}` };
  const fileUrl = `${baseUrl}/drive/v3/files/${encodeURIComponent(input.fileId)}`;

  await verifyAccessToken(
    fetchImpl,
    tokenInfoUrl,
    input.accessToken,
    input.clientId,
  );

  const metadataResponse = await requestGoogle(
    fetchImpl,
    `${fileUrl}?fields=id,name,mimeType,size&supportsAllDrives=true`,
    { headers: authorization },
  );
  await assertDriveResponseOk(metadataResponse);
  const metadata = await readDriveMetadata(metadataResponse);

  if (!isAllowedMimeType(metadata.mimeType, input.allowWord)) {
    throw new GoogleDriveImportError(400, "This file type can't be used.");
  }

  if (metadata.size !== null && metadata.size > MAX_UPLOAD_SIZE_BYTES) {
    throw new GoogleDriveImportError(413, TOO_LARGE_MESSAGE);
  }

  const isGoogleDoc = metadata.mimeType === GOOGLE_DOC_MIME;
  const contentUrl = isGoogleDoc
    ? `${fileUrl}/export?mimeType=${encodeURIComponent(PDF_MIME)}`
    : `${fileUrl}?alt=media&supportsAllDrives=true`;
  const contentResponse = await requestGoogle(fetchImpl, contentUrl, {
    headers: authorization,
  });
  await assertDriveResponseOk(contentResponse);

  let body: Uint8Array | null;

  try {
    body = await readCappedBody(contentResponse, MAX_UPLOAD_SIZE_BYTES);
  } catch {
    throw new GoogleDriveImportError(502, UNREACHABLE_MESSAGE);
  }

  if (!body) {
    throw new GoogleDriveImportError(413, TOO_LARGE_MESSAGE);
  }

  return {
    body,
    contentType: isGoogleDoc ? PDF_MIME : metadata.mimeType,
    driveMimeType: metadata.mimeType,
    filename: buildFilename(metadata.name, metadata.mimeType),
  };
}
