import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createEnvelopeFromFilesSchema,
  stagedSourceFileSchema,
} from "./upload.ts";
import { MAX_SOURCE_FILES_PER_ENVELOPE } from "../types/domain.ts";

const file = {
  filename: "Lease.docx",
  uploadKey: "uploads/user-1/00000000-0000-4000-8000-000000000000.pdf",
};

test("a staged file names a known format and origin", () => {
  const staged = {
    filename: "Lease.docx",
    format: "docx",
    origin: "device",
    pageCount: 3,
    sizeBytes: 1024,
    uploadKey: file.uploadKey,
  };

  assert.deepEqual(stagedSourceFileSchema.parse(staged), staged);
  assert.equal(
    stagedSourceFileSchema.safeParse({ ...staged, format: "docm" }).success,
    false,
  );
  assert.equal(
    stagedSourceFileSchema.safeParse({ ...staged, origin: "dropbox" }).success,
    false,
  );
  assert.equal(
    stagedSourceFileSchema.safeParse({ ...staged, pageCount: 0 }).success,
    false,
  );
});

test("a draft takes between one and the most files allowed", () => {
  assert.deepEqual(
    createEnvelopeFromFilesSchema.parse({
      files: [{ ...file, filename: " Lease.docx ", origin: "google-drive" }],
      title: " Lease ",
    }),
    {
      files: [{ ...file, origin: "google-drive" }],
      title: "Lease",
    },
  );
  assert.equal(
    createEnvelopeFromFilesSchema.safeParse({ files: [], title: "Lease" })
      .success,
    false,
  );
  assert.equal(
    createEnvelopeFromFilesSchema.safeParse({
      files: Array.from(
        { length: MAX_SOURCE_FILES_PER_ENVELOPE + 1 },
        () => file,
      ),
      title: "Lease",
    }).success,
    false,
  );
  assert.equal(
    createEnvelopeFromFilesSchema.safeParse({
      files: [{ ...file, filename: " " }],
      title: "Lease",
    }).success,
    false,
  );
  assert.equal(
    createEnvelopeFromFilesSchema.safeParse({ files: [file], title: " " })
      .success,
    false,
  );
});

test("a draft can name the signer language and the signature card", () => {
  const parsed = createEnvelopeFromFilesSchema.parse({
    files: [file],
    signatureCard: false,
    signerLanguage: "pl",
    title: "Lease",
  });

  assert.equal(parsed.signerLanguage, "pl");
  assert.equal(parsed.signatureCard, false);
  assert.equal(
    createEnvelopeFromFilesSchema.safeParse({
      files: [file],
      signerLanguage: "de",
      title: "Lease",
    }).success,
    false,
  );
  assert.equal(
    createEnvelopeFromFilesSchema.parse({ files: [file], title: "Lease" })
      .signerLanguage,
    undefined,
  );
});
