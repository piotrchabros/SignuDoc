import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { PDFDocument, StandardFonts } from "pdf-lib";
import type pg from "pg";

import { openTestDatabase } from "./db/test-database.ts";
import { getSenderEnvelopeDownload } from "./downloads.ts";
import {
  ELECTRONIC_RECORDS_DISCLOSURE_VERSION,
  getDisclosureVersion,
} from "./electronic-records-disclosure.ts";
import {
  getEnvelopeDetailDataForUser,
  replaceDraftEnvelopeFields,
  replaceDraftEnvelopeSigners,
  sendDraftEnvelope,
} from "./envelopes.ts";
import {
  resumeProviderSigning,
  startProviderSigning,
} from "./provider-signing.ts";
import { verifyAuditChain } from "./services/audit.ts";
import { findSignatures } from "./services/pdf-incremental.ts";
import { resetValidationCache } from "./services/pdf-ltv.ts";
import { startTestPki, type TestPki } from "./services/pki-test-support.ts";
import { checkSignerSignature } from "./services/signer-cms.ts";
import {
  followSigner,
  STAND_IN_CLIENT,
  startProviderStandIns,
  type ProviderStandIns,
} from "./services/signing-provider-test-support.ts";
import { issueSigningLink } from "./services/signing-links.ts";
import { buildEnvelopeSignatureCardKey } from "./services/storage-keys.ts";
import {
  createStorageService,
  type StorageService,
} from "./services/storage.ts";
import { recordSignerConsent, submitSigningForToken } from "./signing.ts";
import { verifyDocumentHash } from "./verify.ts";

// The signature card against a real Postgres. With SignuDoc's own simple
// signature it is the last page of the signed PDF, in the signers' language.
// With a provider's signature the signed PDF cannot take more pages, so the
// card is a file of its own beside it, with its own fingerprint. The provider
// is the eID Easy stand-in, signing with certificates from the test CA.
// Run with `npm run test:db`.

let database: pg.Pool;
let storageDir: string;
let storageService: StorageService;
let pki: TestPki;
let standIns: ProviderStandIns;
const createdUsers: string[] = [];
const envBefore = new Map<string, string | undefined>();

function setEnv(values: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(values)) {
    if (!envBefore.has(name)) {
      envBefore.set(name, process.env[name]);
    }

    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
}

before(async () => {
  database = await openTestDatabase();
  // The card reads the install's name through the shared pool.
  globalThis.__signudocPgPool = database;
  storageDir = await mkdtemp(path.join(tmpdir(), "signudoc-card-"));
  resetValidationCache();
  pki = await startTestPki();

  const signer = pki.issueSigner({
    commonName: "Qualified Signer",
    qualified: true,
  });

  standIns = await startProviderStandIns({
    chain: [signer.certificate, pki.caCertificate],
    privateKeyPem: signer.privateKeyPem,
  });
  setEnv({
    APP_URL: "https://sign.example.test",
    CSC_API_URL: undefined,
    CSC_CLIENT_ID: undefined,
    CSC_CLIENT_SECRET: undefined,
    EIDEASY_API_URL: standIns.eidEasyUrl,
    EIDEASY_CLIENT_ID: STAND_IN_CLIENT.id,
    EIDEASY_SECRET: STAND_IN_CLIENT.secret,
    EMAIL_CAPTURE_DIR: path.join(storageDir, "outbox"),
    EMAIL_DRIVER: "capture",
    SEAL_TIMESTAMP_URL: undefined,
    SIGNING_PROVIDER: undefined,
    STORAGE_DRIVER: "local",
    STORAGE_LOCAL_DIR: storageDir,
  });
  storageService = createStorageService();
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

  await standIns.close();
  await pki.close();
  resetValidationCache();
  await rm(storageDir, { force: true, recursive: true });
});

type Party = { fieldId: string; id: string; name: string };

/**
 * A draft of one page with two signers, each with a signature field. Riley
 * signs for an organization; Casey is a private person.
 */
async function createDraft(options: {
  signatureCard: boolean;
  signerLanguage: "en" | "pl";
}) {
  const userId = randomUUID();
  const envelopeId = randomUUID();
  const sourcePdf = await PDFDocument.create();
  const font = await sourcePdf.embedFont(StandardFonts.Helvetica);

  sourcePdf
    .addPage([612, 792])
    .drawText("Supply agreement", { font, x: 72, y: 720 });

  const sourceBytes = await sourcePdf.save();
  const sourceKey = `test/${envelopeId}/source.pdf`;

  createdUsers.push(userId);
  await storageService.putObject({
    body: sourceBytes,
    contentType: "application/pdf",
    key: sourceKey,
  });
  await database.query(
    `insert into public."user" (id, name, email, role) values ($1, 'Sam Sender', $2, 'user')`,
    [userId, `${userId}@example.test`],
  );
  await database.query(
    `
      insert into envelopes (
        id, user_id, title, status, source_pdf_key, source_pdf_filename,
        source_pdf_size_bytes, page_count, source_pdf_hash, signer_language,
        signature_card
      ) values ($1, $2, 'Supply agreement', 'draft', $3, 'supply.pdf', $4, 1, $5, $6, $7)
    `,
    [
      envelopeId,
      userId,
      sourceKey,
      sourceBytes.length,
      createHash("sha256").update(sourceBytes).digest("hex"),
      options.signerLanguage,
      options.signatureCard,
    ],
  );
  await database.query(
    `
      insert into envelope_pages (id, envelope_id, page_number, width_pt, height_pt)
      values ($1, $2, 1, 612, 792)
    `,
    [randomUUID(), envelopeId],
  );

  const saved = await replaceDraftEnvelopeSigners(
    userId,
    envelopeId,
    {
      signers: [
        {
          email: "riley@example.test",
          kind: "representative",
          name: "Riley Recipient",
          organizationName: "Acme Trading",
          organizationRole: "Prokurent",
        },
        { email: "casey@example.test", name: "Casey Second" },
      ],
    },
    database,
  );
  const [riley, casey] = saved.signers.map((signer) => signer.id);
  const fields = await replaceDraftEnvelopeFields(
    userId,
    envelopeId,
    {
      fields: [riley!, casey!].map((signerId, index) => ({
        height: 0.06,
        page: 1,
        required: true,
        signerId,
        type: "signature",
        width: 0.3,
        x: 0.1 + index * 0.4,
        y: 0.6,
      })),
    },
    database,
  );
  const party = (id: string, name: string): Party => ({
    fieldId: fields.fields.find((field) => field.signerId === id)!.id!,
    id,
    name,
  });

  return {
    casey: party(casey!, "Casey Second"),
    envelopeId,
    riley: party(riley!, "Riley Recipient"),
    signerLanguage: options.signerLanguage,
    sourceBytes,
    userId,
  };
}

type Draft = Awaited<ReturnType<typeof createDraft>>;

function send(draft: Draft, signatureLevel: "qualified" | "simple") {
  return sendDraftEnvelope(
    draft.userId,
    draft.envelopeId,
    {
      senderEmail: "sam@example.test",
      senderName: "Sam Sender",
      signatureLevel,
    },
    { database },
  );
}

/**
 * A signing link for whoever's turn it is, and their consent. (The real
 * link went out by email.)
 */
async function linkFor(draft: Draft, party: Party) {
  const link = await issueSigningLink({ expiresInSeconds: 3600 });

  await database.query(
    `
      update signers
      set signing_token_hash = $1, signing_token_expires_at = $2
      where id = $3
    `,
    [link.tokenHash, link.exp, party.id],
  );
  await recordSignerConsent(
    link.token,
    {
      disclosureVersion:
        draft.signerLanguage === "en"
          ? ELECTRONIC_RECORDS_DISCLOSURE_VERSION
          : getDisclosureVersion(null, draft.signerLanguage),
    },
    { database },
  );

  return link.token;
}

function submissionFor(party: Party) {
  return {
    clientTimezoneOffsetMinutes: 0,
    fields: [
      {
        fieldId: party.fieldId,
        inputMethod: "typed" as const,
        type: "signature" as const,
        value: party.name,
      },
    ],
  };
}

/** Both signers sign here, one after the other. */
async function signSimply(draft: Draft) {
  for (const party of [draft.riley, draft.casey]) {
    await submitSigningForToken(
      await linkFor(draft, party),
      submissionFor(party),
      { database, storageService },
    );
  }
}

/** Both signers sign at the provider, each with a certificate in their name. */
async function signAtProvider(draft: Draft) {
  for (const party of [draft.riley, draft.casey]) {
    const issued = pki.issueSigner({ commonName: party.name, qualified: true });

    standIns.setSigner({
      chain: [issued.certificate, pki.caCertificate],
      privateKeyPem: issued.privateKeyPem,
    });

    const started = await startProviderSigning(
      await linkFor(draft, party),
      submissionFor(party),
      { database, storageService },
    );
    const query = await followSigner(started.redirectUrl);

    await resumeProviderSigning(query.get("state") ?? "", query, {
      database,
      storageService,
      verifiedMethodsFor: () => [],
    });
  }
}

async function finishedEnvelope(envelopeId: string) {
  const result = await database.query<{
    signature_card_key: string | null;
    signature_card_sha256: string | null;
    signed_pdf_key: string | null;
    signed_pdf_sha256: string | null;
    status: string;
  }>(
    `
      select status, signed_pdf_key, signed_pdf_sha256,
        signature_card_key, signature_card_sha256
      from envelopes where id = $1
    `,
    [envelopeId],
  );

  return result.rows[0]!;
}

async function storedBytes(key: string | null) {
  assert.ok(key, "nothing was stored");

  return (await storageService.getObject(key)).body;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The text of each page of a PDF, in page order. */
async function pageTexts(pdfBytes: Uint8Array): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const document = await pdfjs.getDocument({
    data: new Uint8Array(pdfBytes),
    useSystemFonts: false,
    verbosity: 0,
  }).promise;
  const pages: string[] = [];

  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();

    pages.push(
      content.items
        .map((item: { str?: string }) => item.str ?? "")
        .join(" ")
        .replace(/\s+/g, " "),
    );
  }

  await document.destroy();

  return pages;
}

async function recipientLinkTypes(envelopeId: string) {
  const result = await database.query<{ file_type: string; links: number }>(
    `
      select file_type, count(*)::int as links
      from recipient_download_tokens
      where envelope_id = $1
      group by file_type
      order by file_type
    `,
    [envelopeId],
  );

  return result.rows.map((row) => [row.file_type, row.links]);
}

test("the signed PDF ends with a signature card in the signers' language", async () => {
  const draft = await createDraft({
    signatureCard: true,
    signerLanguage: "pl",
  });

  await send(draft, "simple");
  await signSimply(draft);

  const finished = await finishedEnvelope(draft.envelopeId);

  assert.equal(finished.status, "completed");
  // The card is part of the signed PDF, not a file of its own.
  assert.equal(finished.signature_card_key, null);
  assert.equal(finished.signature_card_sha256, null);
  assert.equal(
    (
      await storageService.headObject(
        buildEnvelopeSignatureCardKey({
          envelopeId: draft.envelopeId,
          userId: draft.userId,
        }),
      )
    ).exists,
    false,
  );

  const signedPdf = await storedBytes(finished.signed_pdf_key);
  const sourcePages = (
    await PDFDocument.load(draft.sourceBytes)
  ).getPageCount();
  const pages = await pageTexts(signedPdf);

  assert.equal(pages.length, sourcePages + 1);
  assert.match(pages[0]!, /Supply agreement/);

  const card = pages.at(-1)!;

  assert.match(card, /Karta podpisów/);
  assert.match(card, /Riley Recipient/);
  assert.match(card, /Casey Second/);
  // Who Riley signed for, and as what.
  assert.match(card, /Acme Trading/);
  assert.match(card, /Prokurent/);
  // The card's pages are numbered on their own.
  assert.match(card, /Strona 1 z 1/);
  assert.doesNotMatch(card, /Signature card|Page 1 of 1/);

  // The fingerprint on record is the one of the file with the card in it,
  // so Verify knows the document people were sent.
  assert.equal(finished.signed_pdf_sha256, sha256(signedPdf));

  const verified = await verifyDocumentHash(sha256(signedPdf), database);

  assert.equal(verified.match, true);
  assert.ok(verified.match);
  assert.equal(verified.fileKind, "signed-document");
  assert.equal(verified.envelopeId, draft.envelopeId);
  assert.equal(verified.signerCount, 2);

  assert.deepEqual(await recipientLinkTypes(draft.envelopeId), [
    ["evidence", 2],
    ["signed", 2],
  ]);
  assert.equal((await verifyAuditChain(draft.envelopeId, database)).ok, true);

  const detail = await getEnvelopeDetailDataForUser(
    draft.userId,
    draft.envelopeId,
    database,
  );

  assert.equal(detail?.signatureCard, true);
  assert.equal(detail?.hasSignatureCardFile, false);
});

test("an English envelope gets the card in English", async () => {
  const draft = await createDraft({
    signatureCard: true,
    signerLanguage: "en",
  });

  await send(draft, "simple");
  await signSimply(draft);

  const finished = await finishedEnvelope(draft.envelopeId);
  const pages = await pageTexts(await storedBytes(finished.signed_pdf_key));

  assert.equal(pages.length, 2);
  assert.match(pages[1]!, /Signature card/);
  assert.match(pages[1]!, /Page 1 of 1/);
  assert.doesNotMatch(pages[1]!, /Karta podpisów/);
});

test("without the card the signed PDF has the pages of the source", async () => {
  const draft = await createDraft({
    signatureCard: false,
    signerLanguage: "pl",
  });

  await send(draft, "simple");
  await signSimply(draft);

  const finished = await finishedEnvelope(draft.envelopeId);

  assert.equal(finished.status, "completed");
  assert.equal(finished.signature_card_key, null);

  const signedPdf = await storedBytes(finished.signed_pdf_key);
  const pages = await pageTexts(signedPdf);

  assert.equal(pages.length, 1);
  assert.doesNotMatch(pages[0]!, /Karta podpisów/);
  assert.equal(finished.signed_pdf_sha256, sha256(signedPdf));
});

test("with a provider's signatures the card is a file of its own", async () => {
  const draft = await createDraft({
    signatureCard: true,
    signerLanguage: "pl",
  });

  await send(draft, "qualified");
  await signAtProvider(draft);

  const finished = await finishedEnvelope(draft.envelopeId);

  assert.equal(finished.status, "completed");

  // No page was added after the signatures: each one still covers the bytes
  // its signer signed.
  const signedPdf = await storedBytes(finished.signed_pdf_key);

  assert.equal(sha256(signedPdf), finished.signed_pdf_sha256);

  const signatures = findSignatures(signedPdf).filter(
    (signature) => signature.subFilter === "ETSI.CAdES.detached",
  );

  assert.equal(signatures.length, 2);

  for (const signature of signatures) {
    const [, firstLength, restStart, restLength] = signature.byteRange;
    const digest = createHash("sha256")
      .update(signedPdf.subarray(0, firstLength))
      .update(signedPdf.subarray(restStart, restStart + restLength))
      .digest();

    assert.equal(
      checkSignerSignature(signature.contents, digest, { level: "qualified" })
        .qualified,
      true,
    );
  }

  const signedPages = await pageTexts(signedPdf);

  assert.equal(signedPages.length, 1);
  assert.doesNotMatch(signedPages[0]!, /Karta podpisów/);

  // The card is stored beside it, with its fingerprint on record.
  assert.equal(
    finished.signature_card_key,
    buildEnvelopeSignatureCardKey({
      envelopeId: draft.envelopeId,
      userId: draft.userId,
    }),
  );

  const cardPdf = await storedBytes(finished.signature_card_key);

  assert.equal(finished.signature_card_sha256, sha256(cardPdf));
  assert.notEqual(finished.signature_card_sha256, finished.signed_pdf_sha256);

  const cardPages = await pageTexts(cardPdf);

  assert.equal(cardPages.length, 1);
  assert.match(cardPages[0]!, /Karta podpisów/);
  assert.match(cardPages[0]!, /Riley Recipient/);
  assert.match(cardPages[0]!, /Casey Second/);
  assert.match(cardPages[0]!, /Strona 1 z 1/);

  // Verify knows both files, and says which one it was given.
  const card = await verifyDocumentHash(sha256(cardPdf), database);

  assert.ok(card.match);
  assert.equal(card.fileKind, "signature-card");
  assert.equal(card.envelopeId, draft.envelopeId);

  const signed = await verifyDocumentHash(sha256(signedPdf), database);

  assert.ok(signed.match);
  assert.equal(signed.fileKind, "signed-document");

  // The sender can download it, and each signer was given a link to it.
  const download = await getSenderEnvelopeDownload(
    draft.userId,
    draft.envelopeId,
    "signature-card",
    { database },
  );

  assert.equal(download.fileType, "signature-card");
  assert.equal(download.key, finished.signature_card_key);
  assert.deepEqual(await recipientLinkTypes(draft.envelopeId), [
    ["evidence", 2],
    ["signature-card", 2],
    ["signed", 2],
  ]);
  assert.equal(
    (
      await getEnvelopeDetailDataForUser(
        draft.userId,
        draft.envelopeId,
        database,
      )
    )?.hasSignatureCardFile,
    true,
  );
  assert.equal((await verifyAuditChain(draft.envelopeId, database)).ok, true);
});

test("with a provider's signatures and no card, no card is stored", async () => {
  const draft = await createDraft({
    signatureCard: false,
    signerLanguage: "en",
  });

  await send(draft, "qualified");
  await signAtProvider(draft);

  const finished = await finishedEnvelope(draft.envelopeId);

  assert.equal(finished.status, "completed");
  assert.equal(finished.signature_card_key, null);
  assert.equal(finished.signature_card_sha256, null);
  assert.equal(
    (
      await storageService.headObject(
        buildEnvelopeSignatureCardKey({
          envelopeId: draft.envelopeId,
          userId: draft.userId,
        }),
      )
    ).exists,
    false,
  );
  assert.deepEqual(await recipientLinkTypes(draft.envelopeId), [
    ["evidence", 2],
    ["signed", 2],
  ]);
});
