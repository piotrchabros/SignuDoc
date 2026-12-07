import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { PDFDocument, PDFName } from "pdf-lib";

import type { DbExecutor } from "./db/connection.ts";
import {
  assembleSourcePdf,
  type CreateEnvelopeRequest,
  type EnvelopeSource,
  normalizeCreateRequest,
} from "./envelope-sources.ts";
import {
  DocumentImportError,
  getPdfImportErrorMessage,
} from "./services/document-import.ts";
import { PendingUploadError } from "./services/pending-uploads.ts";
import { envelopeTitleSchema } from "./schemas/common.ts";
import type { PreparedPdf } from "./services/source-document.ts";
import {
  StorageObjectNotFoundError,
  type StorageService,
} from "./services/storage/types.ts";
import {
  MAX_SOURCE_FILES_PER_ENVELOPE,
  MAX_UPLOAD_SIZE_BYTES,
} from "./types/domain.ts";

const USER_ID = "user_abc123";

function pendingKey(extension = "pdf", userId = USER_ID) {
  return `uploads/${userId}/${randomUUID()}.${extension}`;
}

function streamOf(body: Uint8Array) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(body);
      controller.close();
    },
  });
}

// Holds the given files; a key it doesn't hold reads as not found.
function storageWith(files: Record<string, Uint8Array>) {
  const deleted: string[] = [];
  const storageService: StorageService = {
    async deleteObject(key) {
      deleted.push(key);
    },
    async getObject() {
      throw new Error("not used");
    },
    async getObjectStream(key) {
      const body = files[key];

      if (!body) {
        throw new StorageObjectNotFoundError(key);
      }

      return {
        bucketName: "test",
        contentLength: body.length,
        key,
        stream: streamOf(body),
      };
    },
    async headObject() {
      throw new Error("not used");
    },
    async putObject() {
      throw new Error("not used");
    },
  };

  return { deleted, storageService };
}

// Notes the statements it is given instead of running them.
function recordingDatabase() {
  const queries: { text: string; values?: unknown[] }[] = [];
  const database = {
    async query(text: string, values?: unknown[]) {
      queries.push({ text, values });

      return { rowCount: 0, rows: [] };
    },
  } as unknown as DbExecutor;

  return { database, queries };
}

async function createPdf(sizes: readonly [number, number][]) {
  const document = await PDFDocument.create();

  for (const size of sizes) {
    document.addPage(size);
  }

  return document.save();
}

async function pageSizes(bytes: Uint8Array) {
  const document = await PDFDocument.load(bytes);

  return document.getPages().map((page) => {
    const { height, width } = page.getSize();

    return [width, height];
  });
}

function jsonRequest(body: unknown) {
  return new Request("http://localhost/api/envelopes", {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
}

function formRequest(form: FormData, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/envelopes", {
    body: form,
    headers,
    method: "POST",
  });
}

function assertRequest(
  value: CreateEnvelopeRequest | Response,
): CreateEnvelopeRequest {
  assert.ok(!(value instanceof Response), "expected a request, not a response");

  return value;
}

async function assertErrorResponse(
  value: CreateEnvelopeRequest | Response,
  status: number,
  error: string,
) {
  assert.ok(value instanceof Response, "expected a response");
  assert.equal(value.status, status);
  assert.deepEqual(await value.json(), { error });
}

function sourceOf(body: Uint8Array, filename: string): EnvelopeSource {
  return {
    origin: "device",
    read: async () => ({ body, contentType: "application/pdf", filename }),
  };
}

test("a multipart form with one file gives one source", async () => {
  const pdf = await createPdf([[200, 300]]);
  const form = new FormData();

  form.set("title", "Lease");
  form.append(
    "file",
    new File([new Uint8Array(pdf)], "lease.pdf", { type: "application/pdf" }),
  );

  const request = assertRequest(
    await normalizeCreateRequest(formRequest(form), USER_ID),
  );

  assert.equal(request.title, "Lease");
  assert.equal(request.sources.length, 1);
  assert.equal(request.sources[0].origin, "device");
  assert.equal(request.sources[0].key, undefined);

  const file = await request.sources[0].read();

  assert.deepEqual(file.body, pdf);
  assert.equal(file.filename, "lease.pdf");
  assert.equal(file.contentType, "application/pdf");
});

test("a multipart form keeps its files in order", async () => {
  const form = new FormData();

  form.set("title", "Pack");
  form.append("file", new File(["a"], "one.pdf"));
  form.append("file", new File(["b"], "two.pdf"));

  const request = assertRequest(
    await normalizeCreateRequest(formRequest(form), USER_ID),
  );
  const names = await Promise.all(
    request.sources.map(async (source) => (await source.read()).filename),
  );

  assert.deepEqual(names, ["one.pdf", "two.pdf"]);
});

test("a multipart form over the request limit is refused before reading", async () => {
  const form = new FormData();

  form.set("title", "Lease");

  await assertErrorResponse(
    await normalizeCreateRequest(
      formRequest(form, { "content-length": String(50 * 1024 * 1024) }),
      USER_ID,
    ),
    413,
    "This file exceeds the 20 MB limit.",
  );
});

test("a multipart form without a file or with too many is refused", async () => {
  const empty = new FormData();

  empty.set("title", "Lease");

  await assertErrorResponse(
    await normalizeCreateRequest(formRequest(empty), USER_ID),
    400,
    "A PDF file is required.",
  );

  const crowded = new FormData();

  crowded.set("title", "Lease");

  for (let index = 0; index <= MAX_SOURCE_FILES_PER_ENVELOPE; index++) {
    crowded.append("file", new File(["x"], `${String(index)}.pdf`));
  }

  await assertErrorResponse(
    await normalizeCreateRequest(formRequest(crowded), USER_ID),
    400,
    getPdfImportErrorMessage("too_many_files"),
  );
});

test("the original JSON body names one pending upload", async () => {
  const pdf = await createPdf([[200, 300]]);
  const key = pendingKey();
  const { storageService } = storageWith({ [key]: pdf });
  const request = assertRequest(
    await normalizeCreateRequest(
      jsonRequest({ filename: "contract", title: "Contract", uploadKey: key }),
      USER_ID,
      { storageService: () => storageService },
    ),
  );

  assert.equal(request.title, "Contract");
  assert.equal(request.sources.length, 1);
  assert.equal(request.sources[0].key, key);

  const file = await request.sources[0].read();

  assert.deepEqual(file.body, pdf);
  // The key's extension wins over the name the browser sent.
  assert.equal(file.filename, "contract.pdf");
});

test("a bad title is reported as the title's problem", async () => {
  const expected = envelopeTitleSchema.safeParse("x".repeat(161)).error
    ?.issues[0]?.message;

  assert.ok(expected);

  for (const body of [
    { filename: "a.pdf", title: "x".repeat(161), uploadKey: pendingKey() },
    {
      files: [{ filename: "a.pdf", uploadKey: pendingKey() }],
      title: "x".repeat(161),
    },
  ]) {
    await assertErrorResponse(
      await normalizeCreateRequest(jsonRequest(body), USER_ID),
      400,
      expected,
    );
  }
});

test("a list of pending uploads keeps its order and origins", async () => {
  const keys = [pendingKey(), pendingKey("docx"), pendingKey()];
  const request = assertRequest(
    await normalizeCreateRequest(
      jsonRequest({
        files: [
          { filename: "a.pdf", uploadKey: keys[0] },
          { filename: "b.docx", origin: "google-drive", uploadKey: keys[1] },
          { filename: "c.pdf", origin: "device", uploadKey: keys[2] },
        ],
        title: "Pack",
      }),
      USER_ID,
    ),
  );

  assert.deepEqual(
    request.sources.map((source) => [source.key, source.origin]),
    [
      [keys[0], "device"],
      [keys[1], "google-drive"],
      [keys[2], "device"],
    ],
  );
});

test("a list naming the same upload twice or another user's is refused", async () => {
  const key = pendingKey();

  for (const files of [
    [
      { filename: "a.pdf", uploadKey: key },
      { filename: "b.pdf", uploadKey: key },
    ],
    [{ filename: "a.pdf", uploadKey: pendingKey("pdf", "user_other") }],
    [{ filename: "a.pdf", uploadKey: "uploads/../secret.pdf" }],
  ]) {
    await assertErrorResponse(
      await normalizeCreateRequest(
        jsonRequest({ files, title: "Pack" }),
        USER_ID,
      ),
      400,
      "Invalid upload reference.",
    );
  }
});

test("a list of more than the limit is refused", async () => {
  const files = Array.from(
    { length: MAX_SOURCE_FILES_PER_ENVELOPE + 1 },
    () => ({ filename: "a.pdf", uploadKey: pendingKey() }),
  );

  await assertErrorResponse(
    await normalizeCreateRequest(
      jsonRequest({ files, title: "Pack" }),
      USER_ID,
    ),
    400,
    getPdfImportErrorMessage("too_many_files"),
  );
});

test("the language and signature card default to English and on", async () => {
  const form = new FormData();

  form.set("title", "Lease");
  form.append("file", new File(["a"], "lease.pdf"));

  for (const value of [
    await normalizeCreateRequest(formRequest(form), USER_ID),
    await normalizeCreateRequest(
      jsonRequest({
        filename: "a.pdf",
        title: "Lease",
        uploadKey: pendingKey(),
      }),
      USER_ID,
    ),
    await normalizeCreateRequest(
      jsonRequest({
        files: [{ filename: "a.pdf", uploadKey: pendingKey() }],
        title: "Lease",
      }),
      USER_ID,
    ),
  ]) {
    assert.deepEqual(assertRequest(value).options, {
      signatureCard: true,
      signerLanguage: "en",
    });
  }
});

test("the language and signature card chosen with the upload are kept", async () => {
  const form = new FormData();

  form.set("title", "Lease");
  form.set("signerLanguage", "pl");
  form.set("signatureCard", "false");
  form.append("file", new File(["a"], "lease.pdf"));

  for (const value of [
    await normalizeCreateRequest(formRequest(form), USER_ID),
    await normalizeCreateRequest(
      jsonRequest({
        filename: "a.pdf",
        signatureCard: false,
        signerLanguage: "pl",
        title: "Lease",
        uploadKey: pendingKey(),
      }),
      USER_ID,
    ),
    await normalizeCreateRequest(
      jsonRequest({
        files: [{ filename: "a.pdf", uploadKey: pendingKey() }],
        signatureCard: false,
        signerLanguage: "pl",
        title: "Lease",
      }),
      USER_ID,
    ),
  ]) {
    assert.deepEqual(assertRequest(value).options, {
      signatureCard: false,
      signerLanguage: "pl",
    });
  }
});

test("an unknown language or signature card value is refused", async () => {
  for (const [name, value] of [
    ["signerLanguage", "de"],
    ["signatureCard", "yes"],
  ]) {
    const form = new FormData();

    form.set("title", "Lease");
    form.set(name, value);
    form.append("file", new File(["a"], "lease.pdf"));

    await assertErrorResponse(
      await normalizeCreateRequest(formRequest(form), USER_ID),
      400,
      "Invalid envelope request.",
    );
  }

  await assertErrorResponse(
    await normalizeCreateRequest(
      jsonRequest({
        filename: "a.pdf",
        signerLanguage: "de",
        title: "Lease",
        uploadKey: pendingKey(),
      }),
      USER_ID,
    ),
    400,
    "Invalid envelope request.",
  );
});

test("one source comes back byte for byte under its own name", async () => {
  const pdf = await createPdf([[200, 300]]);
  const assembled = await assembleSourcePdf(
    [sourceOf(pdf, "lease.pdf")],
    "Lease",
    { gotenberg: null },
  );

  assert.deepEqual(assembled.body, pdf);
  assert.equal(assembled.filename, "lease.pdf");
  assert.equal(assembled.sourceFiles.length, 1);
  assert.deepEqual(
    { ...assembled.sourceFiles[0], sha256: undefined },
    {
      filename: "lease.pdf",
      format: "pdf",
      origin: "device",
      pageCount: 1,
      sha256: undefined,
    },
  );
  assert.match(assembled.sourceFiles[0].sha256, /^[0-9a-f]{64}$/);
});

test("several sources are joined in order under the title", async () => {
  const first = await createPdf([[100, 100]]);
  const second = await createPdf([
    [200, 200],
    [210, 210],
  ]);
  const third = await createPdf([[300, 300]]);
  // Reads finish out of order; the result must not.
  const delays = [30, 0, 10];
  const sources = [first, second, third].map((body, index) => ({
    origin: index === 1 ? ("google-drive" as const) : ("device" as const),
    read: async () => {
      await new Promise((resolve) => setTimeout(resolve, delays[index]));

      return {
        body,
        contentType: null,
        filename: `part-${String(index + 1)}.pdf`,
      };
    },
  }));
  const assembled = await assembleSourcePdf(sources, "Big: pack?", {
    gotenberg: null,
  });

  assert.deepEqual(await pageSizes(assembled.body), [
    [100, 100],
    [200, 200],
    [210, 210],
    [300, 300],
  ]);
  assert.equal(assembled.filename, "Big pack.pdf");
  assert.deepEqual(
    assembled.sourceFiles.map((file) => [
      file.filename,
      file.origin,
      file.pageCount,
    ]),
    [
      ["part-1.pdf", "device", 1],
      ["part-2.pdf", "google-drive", 2],
      ["part-3.pdf", "device", 1],
    ],
  );
  assert.ok(
    assembled.sourceFiles.every((file) => !JSON.stringify(file).includes("@")),
  );
});

test("no more than two sources are prepared at once", async () => {
  const pdf = await createPdf([[100, 100]]);
  let running = 0;
  let peak = 0;
  const sources = Array.from({ length: 5 }, (_, index) =>
    sourceOf(pdf, `${String(index)}.pdf`),
  );

  await assembleSourcePdf(sources, "Pack", {
    prepare: async (input) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;

      return {
        body: input.body,
        converted: false,
        filename: input.filename,
        format: "pdf",
        originalFilename: input.filename,
        originalSha256: "0".repeat(64),
        pageCount: 1,
        sizeBytes: input.body.length,
      } satisfies PreparedPdf;
    },
  });

  assert.equal(peak, 2);
});

test("more sources than the limit are refused", async () => {
  const pdf = await createPdf([[100, 100]]);
  const sources = Array.from(
    { length: MAX_SOURCE_FILES_PER_ENVELOPE + 1 },
    () => sourceOf(pdf, "a.pdf"),
  );

  await assert.rejects(
    assembleSourcePdf(sources, "Pack", { gotenberg: null }),
    (error: unknown) =>
      error instanceof DocumentImportError && error.code === "too_many_files",
  );
});

// A one-page PDF of about `bytes` bytes: its content stream is padding.
async function createLargePdf(bytes: number) {
  const document = await PDFDocument.create();
  const page = document.addPage([100, 100]);
  const contents = document.context.register(
    document.context.stream(new Uint8Array(bytes).fill(0x20)),
  );

  page.node.set(PDFName.of("Contents"), contents);

  return document.save();
}

test("files that are together over the size limit are refused", async () => {
  const half = await createLargePdf(Math.ceil(MAX_UPLOAD_SIZE_BYTES / 2) + 1);
  const prepare = async (input: { body: Uint8Array; filename: string }) =>
    ({
      body: input.body,
      converted: false,
      filename: input.filename,
      format: "pdf",
      originalFilename: input.filename,
      originalSha256: "0".repeat(64),
      pageCount: 1,
      sizeBytes: input.body.length,
    }) satisfies PreparedPdf;

  await assert.rejects(
    assembleSourcePdf(
      [sourceOf(half, "a.pdf"), sourceOf(half, "b.pdf")],
      "Pack",
      { prepare },
    ),
    (error: unknown) =>
      error instanceof DocumentImportError && error.code === "merged_too_large",
  );
});

test("a Word upload without Gotenberg can't be converted", async () => {
  const key = pendingKey("docx");
  // A ZIP's first bytes are enough: nothing past the format check runs.
  const docx = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
  const { storageService } = storageWith({ [key]: docx });
  const request = assertRequest(
    await normalizeCreateRequest(
      jsonRequest({
        files: [{ filename: "letter.docx", uploadKey: key }],
        title: "Letter",
      }),
      USER_ID,
      { storageService: () => storageService },
    ),
  );

  await assert.rejects(
    assembleSourcePdf(request.sources, request.title, { gotenberg: null }),
    (error: unknown) =>
      error instanceof DocumentImportError &&
      error.code === "conversion_unavailable",
  );
});

test("every pending upload is discarded, even after a failed read", async () => {
  const pdf = await createPdf([[100, 100]]);
  const keys = [pendingKey(), pendingKey(), pendingKey()];
  // The second file is gone.
  const { deleted, storageService } = storageWith({
    [keys[0]]: pdf,
    [keys[2]]: pdf,
  });
  const { database, queries } = recordingDatabase();
  const request = assertRequest(
    await normalizeCreateRequest(
      jsonRequest({
        files: keys.map((uploadKey) => ({ filename: "a.pdf", uploadKey })),
        title: "Pack",
      }),
      USER_ID,
      { database, storageService: () => storageService },
    ),
  );

  await assert.rejects(
    assembleSourcePdf(request.sources, request.title, { gotenberg: null }),
    PendingUploadError,
  );
  await request.cleanUp();

  assert.deepEqual([...deleted].sort(), [...keys].sort());
  assert.deepEqual(
    queries.map((query) => query.values?.[0]).sort(),
    [...keys].sort(),
  );
});

test("pending uploads are discarded even when none was read", async () => {
  const keys = [pendingKey(), pendingKey()];
  const { deleted, storageService } = storageWith({});
  const { database } = recordingDatabase();
  const request = assertRequest(
    await normalizeCreateRequest(
      jsonRequest({
        files: keys.map((uploadKey) => ({ filename: "a.pdf", uploadKey })),
        title: "Pack",
      }),
      USER_ID,
      { database, storageService: () => storageService },
    ),
  );

  await request.cleanUp();

  assert.deepEqual([...deleted].sort(), [...keys].sort());
});

test("cleanUp does not throw when storage can't be set up", async () => {
  const request = assertRequest(
    await normalizeCreateRequest(
      jsonRequest({
        files: [{ filename: "a.pdf", uploadKey: pendingKey() }],
        title: "Pack",
      }),
      USER_ID,
      {
        storageService: () => {
          throw new Error("no storage");
        },
      },
    ),
  );

  await request.cleanUp();
});
