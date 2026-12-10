import assert from "node:assert/strict";
import { test } from "node:test";

import type { DbExecutor } from "./db/connection.ts";
import { verifyDocumentHash } from "./verify.ts";

const signedHash = "a".repeat(64);
const evidenceHash = "b".repeat(64);
const cardHash = "c".repeat(64);

function fakeDatabase(row: Record<string, unknown> | null) {
  const seen: { text: string } = { text: "" };
  const database = {
    query: (text: string) => {
      seen.text = text;

      return Promise.resolve({
        rowCount: row ? 1 : 0,
        rows: row ? [row] : [],
      });
    },
  } as unknown as DbExecutor;

  return { database, seen };
}

const storedRow = {
  approverCount: 0,
  completedAt: 1_700_000_000,
  declinedAt: null,
  envelopeId: "env_1",
  evidenceSha256: evidenceHash,
  recipientEvidenceSha256: null,
  signatureCardSha256: cardHash,
  signedPdfSha256: signedHash,
  signerCount: 2,
  status: "completed",
  title: "Lease",
  voidedAt: null,
};

test("each stored fingerprint names its own kind of file", async () => {
  const cases = [
    [signedHash, "signed-document"],
    [cardHash, "signature-card"],
    [evidenceHash, "certificate"],
  ] as const;

  for (const [hash, fileKind] of cases) {
    const { database } = fakeDatabase(storedRow);
    const result = await verifyDocumentHash(hash, database);

    assert.equal(result.match, true);
    assert.equal(result.match && result.fileKind, fileKind);
  }
});

test("the lookup also matches the signature card's fingerprint", async () => {
  const { database, seen } = fakeDatabase(null);

  assert.deepEqual(await verifyDocumentHash(cardHash, database), {
    match: false,
  });
  assert.match(seen.text, /e\.signature_card_sha256 = \$1/);
});
