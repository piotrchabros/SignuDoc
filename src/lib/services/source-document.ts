import { createHash } from "node:crypto";

import {
  type GotenbergConfig,
  readGotenbergConfig,
} from "../document-integrations.ts";
import {
  MAX_UPLOAD_SIZE_BYTES,
  type SourceDocumentFormat,
} from "../types/domain.ts";
import { DocumentImportError, importPdfDocument } from "./document-import.ts";
import { convertToPdfWithGotenberg, GotenbergError } from "./gotenberg.ts";

// A source document is one file a sender adds to an envelope: a PDF, or a
// Word, OpenDocument or RTF file that Gotenberg turns into one. The name's
// extension and the file's first bytes must agree before anything is done
// with it, and whatever PDF comes out is validated like any other upload.

export const SOURCE_CONTENT_TYPES: Record<
  SourceDocumentFormat,
  readonly string[]
> = {
  doc: ["application/msword"],
  docx: [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ],
  odt: ["application/vnd.oasis.opendocument.text"],
  pdf: ["application/pdf"],
  rtf: ["application/rtf", "text/rtf"],
};

// Sent by browsers and storage for a file whose type they don't know.
const GENERIC_CONTENT_TYPE = "application/octet-stream";

const FORMAT_EXTENSIONS: Record<SourceDocumentFormat, string> = {
  doc: ".doc",
  docx: ".docx",
  odt: ".odt",
  pdf: ".pdf",
  rtf: ".rtf",
};

const ODT_MIMETYPE = "application/vnd.oasis.opendocument.text";

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // PK\x03\x04
const RTF_MAGIC = [0x7b, 0x5c, 0x72, 0x74, 0x66]; // {\rtf

export function extensionFor(format: SourceDocumentFormat): string {
  return FORMAT_EXTENSIONS[format];
}

/**
 * The format a file name claims. Macro-enabled Word files (.docm, .dotm)
 * and anything else unknown give null.
 */
export function formatFromFilename(
  filename: string,
): SourceDocumentFormat | null {
  const match = /\.([a-z0-9]+)$/i.exec(filename.trim());
  const extension = match?.[1]?.toLowerCase();

  switch (extension) {
    case "doc":
    case "docx":
    case "odt":
    case "pdf":
    case "rtf":
      return extension;
    default:
      return null;
  }
}

function startsWith(body: Uint8Array, magic: readonly number[]): boolean {
  return (
    body.length >= magic.length &&
    magic.every((byte, index) => body[index] === byte)
  );
}

type ZipEntry = {
  compressedSize: number;
  localHeaderOffset: number;
  method: number;
  name: string;
};

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_MIN_SIZE = 22;
const MAX_ZIP_ENTRIES = 10_000;

// Lists a ZIP file's entries from its central directory, which (unlike the
// local headers) always carries each entry's size. Only what is needed to
// tell the formats apart; null for anything that doesn't parse.
function listZipEntries(body: Uint8Array): ZipEntry[] | null {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const decoder = new TextDecoder("utf-8");
  const earliest = Math.max(0, body.length - EOCD_MIN_SIZE - 0xffff);
  let eocd = -1;

  for (let offset = body.length - EOCD_MIN_SIZE; offset >= earliest; offset--) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      eocd = offset;
      break;
    }
  }

  if (eocd < 0) {
    return null;
  }

  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const entries: ZipEntry[] = [];

  if (count > MAX_ZIP_ENTRIES) {
    return null;
  }

  for (let index = 0; index < count; index++) {
    if (
      offset + 46 > body.length ||
      view.getUint32(offset, true) !== CENTRAL_SIGNATURE
    ) {
      return null;
    }

    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);

    if (offset + 46 + nameLength > body.length) {
      return null;
    }

    entries.push({
      compressedSize: view.getUint32(offset + 20, true),
      localHeaderOffset: view.getUint32(offset + 42, true),
      method: view.getUint16(offset + 10, true),
      name: decoder.decode(
        body.subarray(offset + 46, offset + 46 + nameLength),
      ),
    });
    offset += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

// The bytes of an entry stored without compression, as ODF requires of
// its "mimetype" entry.
function readStoredEntry(body: Uint8Array, entry: ZipEntry): Uint8Array | null {
  const offset = entry.localHeaderOffset;

  if (entry.method !== 0 || offset + 30 > body.length) {
    return null;
  }

  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);

  if (view.getUint32(offset, true) !== LOCAL_SIGNATURE) {
    return null;
  }

  const start =
    offset +
    30 +
    view.getUint16(offset + 26, true) +
    view.getUint16(offset + 28, true);
  const end = start + entry.compressedSize;

  return end <= body.length ? body.subarray(start, end) : null;
}

function sniffZipFormat(body: Uint8Array): "docx" | "odt" | null {
  const entries = listZipEntries(body);

  if (!entries) {
    return null;
  }

  const names = new Set(entries.map((entry) => entry.name));

  // A macro-enabled document renamed to .docx still carries its macros.
  if (names.has("[Content_Types].xml") && !names.has("word/vbaProject.bin")) {
    return "docx";
  }

  const mimetype = entries.find((entry) => entry.name === "mimetype");
  const content = mimetype ? readStoredEntry(body, mimetype) : null;

  if (content && new TextDecoder("latin1").decode(content) === ODT_MIMETYPE) {
    return "odt";
  }

  return null;
}

function sniffBytes(body: Uint8Array): SourceDocumentFormat | null {
  if (startsWith(body, PDF_MAGIC)) {
    return "pdf";
  }

  if (startsWith(body, OLE_MAGIC)) {
    return "doc";
  }

  if (startsWith(body, RTF_MAGIC)) {
    return "rtf";
  }

  if (startsWith(body, ZIP_MAGIC)) {
    return sniffZipFormat(body);
  }

  return null;
}

/**
 * The file's format when its first bytes match what its name claims, and
 * null otherwise.
 */
export function sniffSourceFormat(
  body: Uint8Array,
  filename: string,
): SourceDocumentFormat | null {
  const claimed = formatFromFilename(filename);

  return claimed !== null && sniffBytes(body) === claimed ? claimed : null;
}

export type PreparedPdf = {
  body: Uint8Array;
  converted: boolean;
  filename: string;
  format: SourceDocumentFormat;
  originalFilename: string;
  originalSha256: string;
  pageCount: number;
  sizeBytes: number;
};

type PrepareInput = {
  body: Uint8Array;
  contentType?: string | null;
  filename: string;
};

type PrepareDeps = {
  convert?: typeof convertToPdfWithGotenberg;
  gotenberg?: GotenbergConfig | null;
};

function pdfFilenameFor(filename: string): string {
  const stem = filename
    .trim()
    .replace(/\.[a-z0-9]+$/i, "")
    .trim();

  return `${stem.length > 0 ? stem : "document"}.pdf`;
}

function contentTypeAllowed(
  format: SourceDocumentFormat,
  contentType: string | null | undefined,
): boolean {
  const normalized = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";

  return (
    normalized.length === 0 ||
    normalized === GENERIC_CONTENT_TYPE ||
    SOURCE_CONTENT_TYPES[format].includes(normalized)
  );
}

async function convert(
  input: PrepareInput,
  config: GotenbergConfig,
  convertImpl: typeof convertToPdfWithGotenberg,
): Promise<Uint8Array> {
  try {
    return await convertImpl(
      { body: input.body, filename: input.filename },
      config,
    );
  } catch (error) {
    if (error instanceof GotenbergError) {
      throw new DocumentImportError(
        error.kind === "too_large" ? "too_large" : "conversion_failed",
      );
    }

    throw error;
  }
}

/**
 * Checks one source file and gives back the PDF to use for it, converting
 * a Word document with Gotenberg first. Throws DocumentImportError.
 */
export async function preparePdfSource(
  input: PrepareInput,
  deps: PrepareDeps = {},
): Promise<PreparedPdf> {
  if (input.body.length > MAX_UPLOAD_SIZE_BYTES) {
    throw new DocumentImportError("too_large");
  }

  const gotenberg =
    deps.gotenberg === undefined ? readGotenbergConfig() : deps.gotenberg;
  // Without Gotenberg only PDFs are taken, and the message says just that.
  const refusal = gotenberg ? "unsupported_type" : "invalid_type";
  const claimed = formatFromFilename(input.filename);

  if (claimed === null) {
    throw new DocumentImportError(refusal);
  }

  if (claimed !== "pdf" && !gotenberg) {
    throw new DocumentImportError("conversion_unavailable");
  }

  const format = sniffSourceFormat(input.body, input.filename);

  if (format === null) {
    throw new DocumentImportError(claimed === "pdf" ? "invalid_type" : refusal);
  }

  if (!contentTypeAllowed(format, input.contentType)) {
    throw new DocumentImportError(format === "pdf" ? "invalid_type" : refusal);
  }

  const converted = format !== "pdf";
  const body =
    !converted || !gotenberg
      ? input.body
      : await convert(
          input,
          gotenberg,
          deps.convert ?? convertToPdfWithGotenberg,
        );
  const filename = pdfFilenameFor(input.filename);
  const imported = await importPdfDocument({
    body,
    contentType: "application/pdf",
    filename,
  });

  return {
    body,
    converted,
    filename,
    format,
    originalFilename: input.filename,
    originalSha256: createHash("sha256").update(input.body).digest("hex"),
    pageCount: imported.pageCount,
    sizeBytes: body.length,
  };
}
