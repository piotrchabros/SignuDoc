import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildEnvelopeOriginalPdfKey,
  buildEnvelopeSignatureCardKey,
  buildEnvelopeThumbnailKey,
  buildTemplatePdfKey,
  isPendingUploadKey,
  pendingUploadFormat,
} from "./storage-keys.ts";

const envelopeId = "0b7f6f0e-2f6a-4d0c-9a53-3f0e7c1f9a11";

test("the picture sits beside the original", () => {
  const sourcePdfKey = buildEnvelopeOriginalPdfKey({
    envelopeId,
    userId: "sender",
  });

  assert.equal(
    buildEnvelopeThumbnailKey({ envelopeId, sourcePdfKey, userId: "sender" }),
    `users/sender/envelopes/${envelopeId}/thumbnail.jpg`,
  );
});

test("the picture stays where the files are when the envelope changes hands", () => {
  const sourcePdfKey = buildEnvelopeOriginalPdfKey({
    envelopeId,
    userId: "sender",
  });

  assert.equal(
    buildEnvelopeThumbnailKey({ envelopeId, sourcePdfKey, userId: "keeper" }),
    `users/sender/envelopes/${envelopeId}/thumbnail.jpg`,
  );
});

test("an original in a shared folder does not share its picture", () => {
  assert.equal(
    buildEnvelopeThumbnailKey({
      envelopeId,
      sourcePdfKey: "imports/batch-7/contract.pdf",
      userId: "sender",
    }),
    `users/sender/envelopes/${envelopeId}/thumbnail.jpg`,
  );
  assert.equal(
    buildEnvelopeThumbnailKey({
      envelopeId,
      sourcePdfKey: "contract.pdf",
      userId: "sender",
    }),
    `users/sender/envelopes/${envelopeId}/thumbnail.jpg`,
  );
});

test("a template's document is kept apart from every envelope's", () => {
  const templateKey = buildTemplatePdfKey({
    templateId: envelopeId,
    userId: "sender",
  });

  assert.equal(
    templateKey,
    `users/sender/templates/${envelopeId}/original.pdf`,
  );
  assert.notEqual(
    templateKey,
    buildEnvelopeOriginalPdfKey({ envelopeId, userId: "sender" }),
  );
});

const pendingId = "3f0e9a2c-5b7d-4e1f-8a6b-0c9d8e7f6a5b";

test("a pending upload may be a PDF or a Word document", () => {
  for (const extension of ["pdf", "docx", "doc", "odt", "rtf"]) {
    const key = `uploads/user_1/${pendingId}.${extension}`;

    assert.equal(isPendingUploadKey(key, "user_1"), true, key);
    assert.equal(pendingUploadFormat(key), extension, key);
  }
});

test("anything else is not a pending upload", () => {
  for (const key of [
    `uploads/user_1/${pendingId}.docm`,
    `uploads/user_1/${pendingId}.exe`,
    `uploads/user_1/${pendingId}.PDF`,
    `uploads/user_1/${pendingId}`,
    "uploads/user_1/contract.pdf",
    `uploads/user_1/nested/${pendingId}.pdf`,
    `uploads//${pendingId}.pdf`,
    `users/user_1/${pendingId}.pdf`,
  ]) {
    assert.equal(isPendingUploadKey(key, "user_1"), false, key);
    assert.equal(pendingUploadFormat(key), null, key);
  }

  assert.equal(
    isPendingUploadKey(`uploads/user_2/${pendingId}.pdf`, "user_1"),
    false,
  );
});

test("a separate signature card sits in the envelope's folder", () => {
  assert.equal(
    buildEnvelopeSignatureCardKey({ envelopeId, userId: "sender" }),
    `users/sender/envelopes/${envelopeId}/signature-card.pdf`,
  );
});
