import type { GotenbergConfig } from "../document-integrations.ts";
import { MAX_UPLOAD_SIZE_BYTES } from "../types/domain.ts";
import { readCappedStream } from "../utils/read-capped-stream.ts";

// Word documents are turned into PDFs by a Gotenberg server the install runs
// itself (LibreOffice behind an HTTP API). Nothing it sends back is trusted:
// the reply is read with the upload size cap and must at least look like a
// PDF. The caller still validates it like any other upload.

export type GotenbergErrorKind =
  "rejected" | "timeout" | "too_large" | "unavailable";

export class GotenbergError extends Error {
  readonly kind: GotenbergErrorKind;

  constructor(kind: GotenbergErrorKind, message: string) {
    super(message);
    this.kind = kind;
    this.name = "GotenbergError";
  }
}

type ConvertInput = {
  body: Uint8Array;
  filename: string;
};

const PDF_MAGIC_HEADER = "%PDF-";

function isAbort(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  );
}

// LibreOffice picks its import filter from the extension, so the name is
// kept, minus anything that could read as a path or break the form header.
function uploadFilename(filename: string): string {
  const name = filename.replace(/[\u0000-\u001f\u007f"\\/]/g, "").trim();

  return name.length > 0 ? name : "document";
}

function statusError(status: number): GotenbergError {
  if (status === 413) {
    return new GotenbergError(
      "too_large",
      "The document is too large to convert.",
    );
  }

  if (status === 503 || status === 504) {
    return new GotenbergError(
      "timeout",
      `Gotenberg did not finish the conversion (HTTP ${String(status)}).`,
    );
  }

  // Auth, routing and server faults are the install's problem, not the
  // document's. Other refusals, and LibreOffice failing on the file (500),
  // are the document's.
  if (status === 401 || status === 403 || status === 404 || status > 500) {
    return new GotenbergError(
      "unavailable",
      `Gotenberg could not be used (HTTP ${String(status)}).`,
    );
  }

  return new GotenbergError(
    "rejected",
    `Gotenberg could not convert the document (HTTP ${String(status)}).`,
  );
}

function startsWithPdfHeader(body: Uint8Array): boolean {
  return (
    body.length >= PDF_MAGIC_HEADER.length &&
    new TextDecoder("latin1").decode(
      body.subarray(0, PDF_MAGIC_HEADER.length),
    ) === PDF_MAGIC_HEADER
  );
}

/** Converts a Word, OpenDocument or RTF file to PDF with Gotenberg. */
export async function convertToPdfWithGotenberg(
  file: ConvertInput,
  config: GotenbergConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<Uint8Array> {
  const form = new FormData();

  form.append(
    "files",
    new Blob([file.body.slice()], { type: "application/octet-stream" }),
    uploadFilename(file.filename),
  );
  form.append("exportFormFields", "false");

  const headers = new Headers();

  if (config.username) {
    const credentials = `${config.username}:${config.password ?? ""}`;

    headers.set(
      "authorization",
      `Basic ${Buffer.from(credentials, "utf8").toString("base64")}`,
    );
  }

  const signal = AbortSignal.timeout(config.timeoutMs);
  let response: Response;

  try {
    response = await fetchImpl(`${config.url}/forms/libreoffice/convert`, {
      body: form,
      headers,
      method: "POST",
      redirect: "error",
      signal,
    });
  } catch (error) {
    if (isAbort(error) || signal.aborted) {
      throw new GotenbergError("timeout", "Gotenberg took too long to answer.");
    }

    throw new GotenbergError("unavailable", "Gotenberg could not be reached.");
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);

    throw statusError(response.status);
  }

  const announced = Number(response.headers.get("content-length"));

  if (Number.isFinite(announced) && announced > MAX_UPLOAD_SIZE_BYTES) {
    await response.body?.cancel().catch(() => undefined);

    throw new GotenbergError("too_large", "The converted PDF is too large.");
  }

  let body: Uint8Array | null;

  try {
    body = response.body
      ? await readCappedStream(response.body, MAX_UPLOAD_SIZE_BYTES)
      : new Uint8Array();
  } catch (error) {
    if (isAbort(error) || signal.aborted) {
      throw new GotenbergError("timeout", "Gotenberg took too long to answer.");
    }

    throw new GotenbergError(
      "unavailable",
      "The converted PDF could not be read.",
    );
  }

  if (!body) {
    throw new GotenbergError("too_large", "The converted PDF is too large.");
  }

  if (!startsWithPdfHeader(body)) {
    throw new GotenbergError("rejected", "Gotenberg did not return a PDF.");
  }

  return body;
}
