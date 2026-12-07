import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { PDFDocument } from "pdf-lib";
import type pg from "pg";

import { openTestDatabase } from "./db/test-database.ts";
import {
  createRecipientDownloadLink,
  DownloadAccessError,
  getPublicEnvelopeDownloadForToken,
} from "./downloads.ts";
import {
  copyEnvelopeToDraft,
  createDraftEnvelope,
  getReviewEnvelopeDataForUser,
  replaceDraftEnvelopeFields,
  replaceDraftEnvelopeSigners,
} from "./envelopes.ts";
import { buildEnvelopeSignatureCardKey } from "./services/storage-keys.ts";
import {
  createStorageService,
  type StorageService,
} from "./services/storage.ts";
import {
  createDraftFromTemplate,
  saveEnvelopeAsTemplate,
} from "./templates.ts";

// The signer language and the signature card choice of an envelope, against
// a real Postgres: what a row gets when nothing is said, what the database
// refuses, that a new draft, a copy and a template carry both, and that a
// recipient's link to a separate signature card is stored and opens it.
// Run with `npm run test:db`.

let database: pg.Pool;
let storageDir: string;
let storageService: StorageService;
let sourcePdf: Uint8Array;
const createdUsers: string[] = [];
const envBefore = new Map<string, string | undefined>();

before(async () => {
  database = await openTestDatabase();
  globalThis.__signudocPgPool = database;
  storageDir = await mkdtemp(path.join(tmpdir(), "signudoc-options-"));

  for (const [name, value] of Object.entries({
    APP_URL: "https://sign.example.test",
    STORAGE_DRIVER: "local",
    STORAGE_LOCAL_DIR: storageDir,
  })) {
    envBefore.set(name, process.env[name]);
    process.env[name] = value;
  }

  storageService = createStorageService();

  const pdf = await PDFDocument.create();

  pdf.addPage([612, 792]);
  sourcePdf = await pdf.save();
});

after(async () => {
  await database.query(`delete from public."user" where id = any($1)`, [
    createdUsers,
  ]);
  await database.end();

  for (const [name, value] of envBefore) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }

  await rm(storageDir, { force: true, recursive: true });
});

async function createUser(): Promise<string> {
  const userId = randomUUID();

  createdUsers.push(userId);
  await database.query(
    `insert into public."user" (id, name, email, role) values ($1, 'Sam Sender', $2, 'user')`,
    [userId, `${userId}@example.test`],
  );

  return userId;
}

/** An envelope row written without naming either option. */
async function insertPlainEnvelope(
  userId: string,
  status: "completed" | "draft" = "draft",
): Promise<string> {
  const envelopeId = randomUUID();

  await database.query(
    `
      insert into envelopes (
        id, user_id, title, status, source_pdf_key, source_pdf_filename,
        source_pdf_size_bytes, page_count, source_pdf_hash, completed_at
      ) values ($1, $2, 'Lease', $3, $4, 'lease.pdf', $5, 1, $6, $7)
    `,
    [
      envelopeId,
      userId,
      status,
      `test/${envelopeId}.pdf`,
      sourcePdf.length,
      createHash("sha256").update(sourcePdf).digest("hex"),
      status === "completed" ? Math.floor(Date.now() / 1000) : null,
    ],
  );

  return envelopeId;
}

async function optionsOf(table: "envelopes" | "templates", id: string) {
  const result = await database.query<{
    signature_card: boolean;
    signer_language: string;
  }>(`select signer_language, signature_card from ${table} where id = $1`, [
    id,
  ]);

  return result.rows[0];
}

/** A draft with these options, one signer and a signature field. */
async function createPreparedDraft(
  userId: string,
  options: { signatureCard?: boolean; signerLanguage?: "en" | "pl" } = {},
) {
  const draft = await createDraftEnvelope(
    userId,
    {
      ...options,
      sourcePdf: { body: sourcePdf, filename: "lease.pdf" },
      title: "Lease",
    },
    { database, storageService },
  );
  const envelopeId = draft.envelope.id;
  const saved = await replaceDraftEnvelopeSigners(
    userId,
    envelopeId,
    { signers: [{ email: "riley@example.test", name: "Riley Recipient" }] },
    database,
  );

  await replaceDraftEnvelopeFields(
    userId,
    envelopeId,
    {
      fields: [
        {
          height: 0.05,
          page: 1,
          required: true,
          signerId: saved.signers[0]!.id,
          type: "signature",
          width: 0.3,
          x: 0.1,
          y: 0.8,
        },
      ],
    },
    database,
  );

  return envelopeId;
}

test("a row that names neither option is in English with a signature card", async () => {
  const userId = await createUser();
  const envelopeId = await insertPlainEnvelope(userId);

  assert.deepEqual(await optionsOf("envelopes", envelopeId), {
    signature_card: true,
    signer_language: "en",
  });

  const stored = await database.query<{
    signature_card_key: string | null;
    signature_card_sha256: string | null;
  }>(
    `select signature_card_key, signature_card_sha256 from envelopes where id = $1`,
    [envelopeId],
  );

  assert.deepEqual(stored.rows[0], {
    signature_card_key: null,
    signature_card_sha256: null,
  });
});

test("the database refuses a signer language it does not know", async () => {
  const userId = await createUser();
  const envelopeId = await insertPlainEnvelope(userId);

  await assert.rejects(
    database.query(
      `update envelopes set signer_language = 'de' where id = $1`,
      [envelopeId],
    ),
    /envelopes_signer_language_check/,
  );
  await database.query(
    `update envelopes set signer_language = 'pl' where id = $1`,
    [envelopeId],
  );
  assert.equal(
    (await optionsOf("envelopes", envelopeId))?.signer_language,
    "pl",
  );

  // A card's fingerprint is a SHA-256 in hex, or nothing.
  await assert.rejects(
    database.query(
      `update envelopes set signature_card_sha256 = 'not-a-hash' where id = $1`,
      [envelopeId],
    ),
    /envelopes_signature_card_sha256_check/,
  );
});

test("a new draft stores the options it was given, and the defaults otherwise", async () => {
  const userId = await createUser();
  const chosen = await createDraftEnvelope(
    userId,
    {
      signatureCard: false,
      signerLanguage: "pl",
      sourcePdf: { body: sourcePdf, filename: "lease.pdf" },
      title: "Umowa najmu",
    },
    { database, storageService },
  );

  assert.deepEqual(await optionsOf("envelopes", chosen.envelope.id), {
    signature_card: false,
    signer_language: "pl",
  });

  const plain = await createDraftEnvelope(
    userId,
    {
      sourcePdf: { body: sourcePdf, filename: "lease.pdf" },
      title: "Lease",
    },
    { database, storageService },
  );

  assert.deepEqual(await optionsOf("envelopes", plain.envelope.id), {
    signature_card: true,
    signer_language: "en",
  });
});

test("the review step shows the options", async () => {
  const userId = await createUser();
  const envelopeId = await createPreparedDraft(userId, {
    signatureCard: false,
    signerLanguage: "pl",
  });
  const review = await getReviewEnvelopeDataForUser(
    userId,
    envelopeId,
    database,
  );

  assert.equal(review?.signerLanguage, "pl");
  assert.equal(review?.signatureCard, false);
});

test("a copy carries both options", async () => {
  const userId = await createUser();

  for (const options of [
    { signatureCard: false, signerLanguage: "pl" },
    { signatureCard: true, signerLanguage: "en" },
  ] as const) {
    const originalId = await createPreparedDraft(userId, options);

    await database.query(
      `update envelopes set status = 'voided', voided_at = $2 where id = $1`,
      [originalId, Math.floor(Date.now() / 1000)],
    );

    const copied = await copyEnvelopeToDraft(userId, originalId, {
      database,
      storageService,
    });

    assert.notEqual(copied.id, originalId);
    assert.deepEqual(await optionsOf("envelopes", copied.id), {
      signature_card: options.signatureCard,
      signer_language: options.signerLanguage,
    });
  }
});

test("a template keeps both options and gives them to the drafts made from it", async () => {
  const userId = await createUser();

  for (const options of [
    { signatureCard: false, signerLanguage: "pl" },
    { signatureCard: true, signerLanguage: "en" },
  ] as const) {
    const originalId = await createPreparedDraft(userId, options);
    const template = await saveEnvelopeAsTemplate(
      userId,
      originalId,
      { name: `Lease ${options.signerLanguage}` },
      { database, storageService },
    );

    assert.deepEqual(await optionsOf("templates", template.id), {
      signature_card: options.signatureCard,
      signer_language: options.signerLanguage,
    });

    const made = await createDraftFromTemplate(
      userId,
      template.id,
      {
        signers: [{ email: "tess@example.test", name: "Tess Tenant" }],
        title: "Lease for 4 Mill Lane",
      },
      { database, storageService },
    );

    assert.deepEqual(await optionsOf("envelopes", made.envelopeId), {
      signature_card: options.signatureCard,
      signer_language: options.signerLanguage,
    });
  }
});

test("a template row that names neither option is in English with a signature card", async () => {
  const userId = await createUser();
  const templateId = randomUUID();

  await database.query(
    `
      insert into templates (
        id, user_id, name, source_pdf_key, source_pdf_filename,
        source_pdf_size_bytes, page_count, roles, fields, created_at,
        updated_at
      ) values ($1, $2, 'Lease', $3, 'lease.pdf', 10, 1, $4::jsonb, '[]'::jsonb, 1, 1)
    `,
    [
      templateId,
      userId,
      `test/${templateId}.pdf`,
      JSON.stringify([{ id: "r1", name: "Client" }]),
    ],
  );

  assert.deepEqual(await optionsOf("templates", templateId), {
    signature_card: true,
    signer_language: "en",
  });
  await assert.rejects(
    database.query(
      `update templates set signer_language = 'de' where id = $1`,
      [templateId],
    ),
    /templates_signer_language_check/,
  );
});

test("a recipient's link to the signature card is stored and opens the card", async () => {
  const userId = await createUser();
  const envelopeId = await insertPlainEnvelope(userId, "completed");
  const signerId = randomUUID();

  await database.query(
    `
      insert into signers (id, envelope_id, name, email, sign_order, status)
      values ($1, $2, 'Riley Recipient', $3, 1, 'signed')
    `,
    [signerId, envelopeId, `${signerId}@example.test`],
  );

  // No separate card yet: the link is stored, and finds nothing to give.
  const early = await createRecipientDownloadLink(
    { envelopeId, fileType: "signature-card", signerId },
    { database },
  );

  await assert.rejects(
    getPublicEnvelopeDownloadForToken(early.token, { database }),
    (error: unknown) =>
      error instanceof DownloadAccessError && error.statusCode === 404,
  );

  const cardKey = buildEnvelopeSignatureCardKey({ envelopeId, userId });
  const card = await PDFDocument.create();

  card.addPage([595, 842]);

  const cardBytes = await card.save();

  await storageService.putObject({
    body: cardBytes,
    contentType: "application/pdf",
    key: cardKey,
  });
  await database.query(
    `
      update envelopes
      set signature_card_key = $2, signature_card_sha256 = $3
      where id = $1
    `,
    [envelopeId, cardKey, createHash("sha256").update(cardBytes).digest("hex")],
  );

  const link = await createRecipientDownloadLink(
    { envelopeId, fileType: "signature-card", signerId },
    { database },
  );
  const stored = await database.query<{ file_type: string }>(
    `
      select file_type from recipient_download_tokens
      where envelope_id = $1 and signer_id = $2
    `,
    [envelopeId, signerId],
  );

  assert.deepEqual(
    stored.rows.map((row) => row.file_type),
    ["signature-card"],
  );

  const download = await getPublicEnvelopeDownloadForToken(link.token, {
    database,
  });

  assert.equal(download.fileType, "signature-card");
  assert.equal(download.key, cardKey);
  assert.equal(download.fileName, "Lease - signature card.pdf");

  // Any other kind of file is still refused by the database.
  await assert.rejects(
    database.query(
      `
        insert into recipient_download_tokens (
          token_hash, envelope_id, signer_id, file_type, expires_at, created_at
        ) values ($1, $2, $3, 'source', 2000000000, 1)
      `,
      ["b".repeat(64), envelopeId, signerId],
    ),
    /recipient_download_tokens_file_type/,
  );
});
