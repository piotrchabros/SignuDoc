import { z } from "zod";

import type { DbExecutor } from "./db/connection.ts";
import type { GotenbergConfig } from "./document-integrations.ts";
import { sanitizeFileNameSegment } from "./downloads.ts";
import { envelopeTitleSchema } from "./schemas/common.ts";
import { type SignerLanguage } from "./i18n/languages.ts";
import { envelopeOptionsSchema } from "./schemas/envelope.ts";
import { createEnvelopeFromFilesSchema } from "./schemas/upload.ts";
import {
  DocumentImportError,
  getPdfImportErrorMessage,
  importPdfDocument,
} from "./services/document-import.ts";
import { mergePdfDocuments } from "./services/document-merge.ts";
import {
  discardPendingUpload,
  readPendingSourceUpload,
} from "./services/pending-uploads.ts";
import {
  extensionFor,
  formatFromFilename,
  preparePdfSource,
} from "./services/source-document.ts";
import { createStorageService } from "./services/storage.ts";
import type { StorageService } from "./services/storage/types.ts";
import { isPendingUploadKey } from "./services/storage-keys.ts";
import {
  MAX_REQUEST_BODY_BYTES,
  MAX_SOURCE_FILES_PER_ENVELOPE,
  MAX_UPLOAD_SIZE_BYTES,
  SIGNER_LANGUAGES,
  type SourceDocumentFormat,
  type SourceFileOrigin,
} from "./types/domain.ts";

// POST /api/envelopes takes the document for a new draft in one of three
// shapes: the files themselves in a multipart form, one file the browser
// already put in the sender's pending folder (the original JSON body), or
// several such files in order. Each shape comes out as the same list of
// sources, which are checked, converted where needed and joined into the
// one PDF the envelope signs.

export type SourceFileBody = {
  body: Uint8Array;
  contentType: string | null;
  filename: string;
};

export type EnvelopeSource = {
  /** Set for a file in the sender's pending folder. */
  key?: string;
  origin: SourceFileOrigin;
  read: () => Promise<SourceFileBody>;
};

/** The envelope options chosen with the upload, defaults filled in. */
export type CreateEnvelopeOptions = {
  signatureCard: boolean;
  signerLanguage: SignerLanguage;
};

export type CreateEnvelopeRequest = {
  /** Deletes every pending file named in the request. Never throws. */
  cleanUp: () => Promise<void>;
  options: CreateEnvelopeOptions;
  sources: EnvelopeSource[];
  title: string;
};

type NormalizeDeps = {
  database?: DbExecutor;
  storageService?: () => StorageService;
};

function invalidRequest(message = "Invalid envelope request."): Response {
  return Response.json({ error: message }, { status: 400 });
}

/**
 * Reads the title and the list of source files from a create request, or
 * gives back the response to send when the request is not one.
 */
export async function normalizeCreateRequest(
  request: Request,
  userId: string,
  deps: NormalizeDeps = {},
): Promise<CreateEnvelopeRequest | Response> {
  const isJson = (request.headers.get("content-type") ?? "")
    .toLowerCase()
    .includes("application/json");

  return isJson
    ? readPendingFilesRequest(request, userId, deps)
    : readFormRequest(request);
}

// The files arrive in the request itself. Used by API clients and older
// browsers; on Vercel a request this size would be refused before it
// reached the app.
async function readFormRequest(
  request: Request,
): Promise<CreateEnvelopeRequest | Response> {
  // A body over the limit is cut short before it gets here, so it could
  // only fail to parse. Say why instead.
  const declaredLength = Number(request.headers.get("content-length"));

  if (declaredLength > MAX_REQUEST_BODY_BYTES) {
    return Response.json(
      { error: "This file exceeds the 20 MB limit." },
      { status: 413 },
    );
  }

  const formData = await request.formData().catch(() => null);

  if (!formData) {
    return invalidRequest(
      "The upload could not be read. Choose the PDF again and retry.",
    );
  }

  const parsedTitle = envelopeTitleSchema.safeParse(formData.get("title"));
  const uploadedFiles = formData.getAll("file");

  if (!parsedTitle.success) {
    return invalidRequest(parsedTitle.error.issues[0]?.message);
  }

  if (
    uploadedFiles.length === 0 ||
    !uploadedFiles.every((file): file is File => file instanceof File)
  ) {
    return invalidRequest("A PDF file is required.");
  }

  if (uploadedFiles.length > MAX_SOURCE_FILES_PER_ENVELOPE) {
    return invalidRequest(getPdfImportErrorMessage("too_many_files"));
  }

  const options = readFormOptions(formData);

  if (!options) {
    return invalidRequest();
  }

  return {
    cleanUp: async () => undefined,
    options,
    sources: uploadedFiles.map((file) => ({
      origin: "device",
      read: async () => ({
        body: new Uint8Array(await file.arrayBuffer()),
        contentType: file.type,
        filename: file.name,
      }),
    })),
    title: parsedTitle.data,
  };
}

// Form fields are text: "true" or "false" for the signature card. Left out
// means the default; anything else is refused.
const formOptionsSchema = z.object({
  signatureCard: z.enum(["true", "false"]).optional(),
  signerLanguage: z.enum(SIGNER_LANGUAGES).optional(),
});

function readFormOptions(formData: FormData): CreateEnvelopeOptions | null {
  const field = (name: string) => {
    const value = formData.get(name);

    return typeof value === "string" && value.trim() !== ""
      ? value.trim()
      : undefined;
  };
  const parsed = formOptionsSchema.safeParse({
    signatureCard: field("signatureCard"),
    signerLanguage: field("signerLanguage"),
  });

  if (!parsed.success) {
    return null;
  }

  return envelopeOptionsSchema.parse({
    signatureCard:
      parsed.data.signatureCard === undefined
        ? undefined
        : parsed.data.signatureCard === "true",
    signerLanguage: parsed.data.signerLanguage,
  });
}

const singleUploadRequestSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  signatureCard: z.boolean().optional(),
  signerLanguage: z.enum(SIGNER_LANGUAGES).optional(),
  title: envelopeTitleSchema,
  uploadKey: z.string().min(1).max(512),
});

type PendingFile = {
  filename: string;
  origin: SourceFileOrigin;
  uploadKey: string;
};

function parsePendingFiles(
  body: unknown,
):
  | { files: PendingFile[]; options: CreateEnvelopeOptions; title: string }
  | Response {
  const hasFileList =
    typeof body === "object" && body !== null && "files" in body;

  if (hasFileList) {
    const parsed = createEnvelopeFromFilesSchema.safeParse(body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];

      if (issue?.path[0] === "title") {
        return invalidRequest(issue.message);
      }

      return invalidRequest(
        issue?.code === "too_big" && issue.path.length === 1
          ? getPdfImportErrorMessage("too_many_files")
          : undefined,
      );
    }

    return {
      files: parsed.data.files.map((file) => ({
        filename: file.filename,
        origin: file.origin ?? "device",
        uploadKey: file.uploadKey,
      })),
      options: envelopeOptionsSchema.parse({
        signatureCard: parsed.data.signatureCard,
        signerLanguage: parsed.data.signerLanguage,
      }),
      title: parsed.data.title,
    };
  }

  const parsed = singleUploadRequestSchema.safeParse(body);

  if (!parsed.success) {
    const issue = parsed.error.issues[0];

    return invalidRequest(
      issue?.path[0] === "title" ? issue.message : undefined,
    );
  }

  return {
    files: [
      {
        filename: parsed.data.filename,
        origin: "device",
        uploadKey: parsed.data.uploadKey,
      },
    ],
    options: envelopeOptionsSchema.parse({
      signatureCard: parsed.data.signatureCard,
      signerLanguage: parsed.data.signerLanguage,
    }),
    title: parsed.data.title,
  };
}

// The key's extension was chosen when the file was staged, after checking
// it, so it wins over whatever name the browser sends along.
function filenameForFormat(
  filename: string,
  format: SourceDocumentFormat,
): string {
  const trimmed = filename.trim();
  const claimed = formatFromFilename(trimmed);

  if (claimed === format) {
    return trimmed;
  }

  const stem = claimed ? trimmed.replace(/\.[a-z0-9]+$/i, "") : trimmed;

  return `${stem}${extensionFor(format)}`;
}

// The browser, or the app itself, has already put the files in the
// sender's pending folder and names where. Each is read back and validated
// like any other upload, and every pending copy is deleted whether or not
// a draft comes out of them.
async function readPendingFilesRequest(
  request: Request,
  userId: string,
  {
    database,
    storageService: createStorage = createStorageService,
  }: NormalizeDeps,
): Promise<CreateEnvelopeRequest | Response> {
  const parsed = parsePendingFiles(await request.json().catch(() => null));

  if (parsed instanceof Response) {
    return parsed;
  }

  const keys = parsed.files.map((file) => file.uploadKey);

  // Checked here as well as on read, so that nothing outside the user's
  // own pending folder can ever be handed to cleanUp.
  if (
    new Set(keys).size !== keys.length ||
    !keys.every((key) => isPendingUploadKey(key, userId))
  ) {
    return invalidRequest("Invalid upload reference.");
  }

  // Created on first use, inside the caller's error handling.
  let storageService: StorageService | undefined;
  const storage = () => (storageService ??= createStorage());

  return {
    cleanUp: async () => {
      let service: StorageService;

      try {
        service = storage();
      } catch (error) {
        // Storage that can't be reached now leaves the files to its own
        // expiry or the daily cleanup.
        console.warn("Could not discard pending uploads.", error);

        return;
      }

      await Promise.all(
        keys.map((key) =>
          discardPendingUpload({ database, key, storageService: service }),
        ),
      );
    },
    options: parsed.options,
    sources: parsed.files.map((file) => ({
      key: file.uploadKey,
      origin: file.origin,
      read: async () => {
        const { body, format } = await readPendingSourceUpload({
          key: file.uploadKey,
          storageService: storage(),
          userId,
        });

        return {
          body,
          contentType: null,
          filename: filenameForFormat(file.filename, format),
        };
      },
    })),
    title: parsed.title,
  };
}

/** What the envelope's "created" audit event records of each source. */
export type SourceFileSummary = {
  filename: string;
  format: SourceDocumentFormat;
  origin: SourceFileOrigin;
  pageCount: number;
  sha256: string;
};

export type AssembledSourcePdf = {
  body: Uint8Array;
  filename: string;
  sourceFiles: SourceFileSummary[];
};

type AssembleDeps = {
  gotenberg?: GotenbergConfig | null;
  prepare?: typeof preparePdfSource;
};

// How many sources are read and converted at once. Conversion is the slow
// part, and Gotenberg handles only so many documents in parallel.
const PREPARE_CONCURRENCY = 2;

async function mapInOrder<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;

  async function worker() {
    while (!failed && next < items.length) {
      const index = next++;

      try {
        results[index] = await run(items[index]);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }

  // Every worker is let finish before a failure is passed on, so nothing
  // is still reading a pending file when the caller deletes it.
  const settled = await Promise.allSettled(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  const rejected = settled.find((outcome) => outcome.status === "rejected");

  if (rejected) {
    throw rejected.reason;
  }

  return results;
}

/**
 * Reads, checks and converts each source, then joins them in order into
 * the PDF a draft is made from. One source comes back byte for byte as
 * uploaded (or as converted). Throws DocumentImportError,
 * PendingUploadError or a storage error.
 */
export async function assembleSourcePdf(
  sources: readonly EnvelopeSource[],
  title: string,
  { gotenberg, prepare = preparePdfSource }: AssembleDeps = {},
): Promise<AssembledSourcePdf> {
  if (sources.length === 0) {
    throw new Error("There are no source files.");
  }

  if (sources.length > MAX_SOURCE_FILES_PER_ENVELOPE) {
    throw new DocumentImportError("too_many_files");
  }

  const prepared = await mapInOrder(
    sources,
    PREPARE_CONCURRENCY,
    async (source) =>
      prepare(
        await source.read(),
        gotenberg === undefined ? {} : { gotenberg },
      ),
  );
  const body = await mergePdfDocuments(prepared.map((part) => part.body));
  const sourceFiles = prepared.map((part, index) => ({
    filename: part.originalFilename,
    format: part.format,
    origin: sources[index].origin,
    pageCount: part.pageCount,
    sha256: part.originalSha256,
  }));

  if (prepared.length === 1) {
    // preparePdfSource has already validated it.
    return { body, filename: prepared[0].filename, sourceFiles };
  }

  if (body.length > MAX_UPLOAD_SIZE_BYTES) {
    throw new DocumentImportError("merged_too_large");
  }

  const filename = `${sanitizeFileNameSegment(title) || "document"}.pdf`;

  await importPdfDocument({ body, contentType: "application/pdf", filename });

  return { body, filename, sourceFiles };
}
