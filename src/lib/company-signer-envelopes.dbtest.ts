import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";

import { PDFDocument } from "pdf-lib";
import type pg from "pg";

import { createApiKey } from "./api-keys.ts";
import {
  apiCreateEnvelopeSchema,
  createEnvelopeForApi,
} from "./api/envelopes.ts";
import { openTestDatabase } from "./db/test-database.ts";
import {
  createDraftEnvelope,
  EnvelopeMutationError,
  getDraftSignerStepDataForUser,
  replaceDraftEnvelopeSigners,
} from "./envelopes.ts";
import {
  createStorageService,
  type StorageService,
} from "./services/storage.ts";

// Company signers on envelopes against a real Postgres: the web upload flow
// adds the default one to a new draft when it asks, a signer picked from a
// company signer takes its saved name and email, and nothing else adds one.
// Run with `npm run test:db`.

const SETTINGS = [
  "APP_URL",
  "DATABASE_URL",
  "EMAIL_CAPTURE_DIR",
  "EMAIL_DRIVER",
  "STORAGE_DRIVER",
  "STORAGE_LOCAL_DIR",
] as const;

let database: pg.Pool;
let workDir: string;
let storageService: StorageService;
let sourcePdf: Uint8Array;
const createdUsers: string[] = [];
const createdCompanySigners: string[] = [];
const settingsBefore = new Map<string, string | undefined>();
// The install's default before these tests, given back afterwards.
let previousDefaultId: string | null = null;
// A word only these company signers have in their addresses.
const marker = `cse${randomUUID().slice(0, 8)}`;

before(async () => {
  database = await openTestDatabase();
  globalThis.__signudocPgPool = database;
  workDir = await mkdtemp(path.join(tmpdir(), "signudoc-company-signers-"));

  for (const name of SETTINGS) {
    settingsBefore.set(name, process.env[name]);
  }

  process.env.APP_URL = "http://localhost:3000";
  process.env.DATABASE_URL =
    process.env.E2E_DATABASE_URL ??
    "postgres://signudoc:signudoc@127.0.0.1:5432/signudoc_e2e";
  process.env.EMAIL_CAPTURE_DIR = path.join(workDir, "outbox");
  process.env.EMAIL_DRIVER = "capture";
  process.env.STORAGE_DRIVER = "local";
  process.env.STORAGE_LOCAL_DIR = path.join(workDir, "storage");
  storageService = createStorageService({
    env: { STORAGE_DRIVER: "local", STORAGE_LOCAL_DIR: workDir },
  });

  const pdf = await PDFDocument.create();

  pdf.addPage([612, 792]);
  sourcePdf = await pdf.save();

  const previous = await database.query<{ id: string }>(
    `select id from company_signers where is_default`,
  );

  previousDefaultId = previous.rows[0]?.id ?? null;
});

beforeEach(async () => {
  await database.query(
    `update company_signers set is_default = false where is_default`,
  );
});

after(async () => {
  await database.query(`delete from public."user" where id = any($1)`, [
    createdUsers,
  ]);
  await database.query(`delete from company_signers where id = any($1)`, [
    createdCompanySigners,
  ]);

  if (previousDefaultId) {
    await database.query(
      `update company_signers set is_default = true where id = $1`,
      [previousDefaultId],
    );
  }

  await database.end();

  for (const [name, value] of settingsBefore) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }

  await rm(workDir, { force: true, recursive: true });
});

async function createUser(): Promise<string> {
  const userId = randomUUID();

  createdUsers.push(userId);
  await database.query(
    `
      insert into public."user" (id, name, email, role, "emailVerified")
      values ($1, 'Sam Sender', $2, 'admin', true)
    `,
    [userId, `${userId}@example.test`],
  );

  return userId;
}

async function addCompanySigner(
  local: string,
  name: string,
  { isDefault = false, jobTitle = null as string | null } = {},
) {
  const id = randomUUID();
  const email = `${local}.${marker}@example.test`;

  createdCompanySigners.push(id);
  await database.query(
    `
      insert into company_signers
        (id, name, email, job_title, is_default, created_at, updated_at)
      values ($1, $2, $3, $4, $5, 1, 1)
    `,
    [id, name, email, jobTitle, isDefault],
  );

  return { email, id, name };
}

async function createDraft(
  userId: string,
  options: {
    addDefaultCompanySigner?: boolean;
    createdAuditMetadata?: Record<string, unknown> | null;
  } = {},
) {
  const draft = await createDraftEnvelope(
    userId,
    {
      sourcePdf: { body: sourcePdf, filename: "lease.pdf" },
      title: "Lease",
    },
    { database, storageService, ...options },
  );

  return draft.envelope.id;
}

async function storedSigners(envelopeId: string) {
  const result = await database.query<{
    company_signer_id: string | null;
    email: string;
    name: string;
    role: string;
    sign_order: number;
    signing_step: number | null;
    status: string;
  }>(
    `
      select name, email, role, sign_order, signing_step, status,
        company_signer_id
      from signers where envelope_id = $1 order by sign_order
    `,
    [envelopeId],
  );

  return result.rows;
}

test("a new draft gets the default company signer only when asked", async () => {
  const userId = await createUser();
  const dana = await addCompanySigner("dana", "Dana Director", {
    isDefault: true,
  });

  const withDefault = await createDraft(userId, {
    addDefaultCompanySigner: true,
    createdAuditMetadata: { sourceFiles: 2 },
  });

  assert.deepEqual(await storedSigners(withDefault), [
    {
      company_signer_id: dana.id,
      email: dana.email,
      name: dana.name,
      role: "signer",
      sign_order: 1,
      signing_step: 1,
      status: "pending",
    },
  ]);

  const created = await database.query<{ metadata: unknown }>(
    `select metadata from audit_events where envelope_id = $1 and event = 'created'`,
    [withDefault],
  );

  assert.deepEqual(created.rows[0]?.metadata, { sourceFiles: 2 });

  const step = await getDraftSignerStepDataForUser(
    userId,
    withDefault,
    database,
  );

  assert.equal(step?.signers[0]?.companySignerId, dana.id);
  assert.deepEqual(step?.companySigners[0], {
    email: dana.email,
    id: dana.id,
    jobTitle: null,
    name: dana.name,
  });

  const withoutOption = await createDraft(userId);

  assert.deepEqual(await storedSigners(withoutOption), []);
});

test("no company signer is added when there is no default", async () => {
  const userId = await createUser();

  await addCompanySigner("nora", "Nora Notdefault");

  const envelopeId = await createDraft(userId, {
    addDefaultCompanySigner: true,
  });

  assert.deepEqual(await storedSigners(envelopeId), []);
});

test("a signer picked from a company signer takes its saved name and email", async () => {
  const userId = await createUser();
  const envelopeId = await createDraft(userId);
  const carla = await addCompanySigner("carla", "Carla Countersign");

  const saved = await replaceDraftEnvelopeSigners(
    userId,
    envelopeId,
    {
      copyRecipients: [{ email: "copy@example.test", name: "Cody Copy" }],
      signers: [
        { email: "riley@example.test", name: "Riley Recipient" },
        {
          companySignerId: carla.id,
          email: "someone-else@example.test",
          name: "Someone Else",
        },
      ],
    },
    database,
  );

  assert.deepEqual(
    saved.signers.map((signer) => [
      signer.name,
      signer.email,
      signer.companySignerId,
    ]),
    [
      ["Riley Recipient", "riley@example.test", null],
      [carla.name, carla.email, carla.id],
    ],
  );

  const rows = await database.query<{
    company_signer_id: string | null;
    role: string;
  }>(
    `select role, company_signer_id from signers where envelope_id = $1 and role = 'cc'`,
    [envelopeId],
  );

  assert.deepEqual(rows.rows, [{ company_signer_id: null, role: "cc" }]);

  // Saving again with the same signer row keeps the link, and dropping the
  // company signer id clears it.
  const carlaSignerId = saved.signers[1]?.id;
  const again = await replaceDraftEnvelopeSigners(
    userId,
    envelopeId,
    {
      signers: [
        { email: "riley@example.test", name: "Riley Recipient" },
        {
          email: "plain@example.test",
          id: carlaSignerId,
          name: "Plain Person",
        },
      ],
    },
    database,
  );

  assert.deepEqual(
    again.signers.map((signer) => [signer.email, signer.companySignerId]),
    [
      ["riley@example.test", null],
      ["plain@example.test", null],
    ],
  );
});

test("an unknown company signer is refused", async () => {
  const userId = await createUser();
  const envelopeId = await createDraft(userId);

  await assert.rejects(
    replaceDraftEnvelopeSigners(
      userId,
      envelopeId,
      {
        signers: [
          {
            companySignerId: randomUUID(),
            email: "ghost@example.test",
            name: "Ghost",
          },
        ],
      },
      database,
    ),
    (error: unknown) =>
      error instanceof EnvelopeMutationError &&
      error.statusCode === 400 &&
      error.message === "That company signer no longer exists.",
  );
  assert.deepEqual(await storedSigners(envelopeId), []);
});

test("deleting a company signer leaves its signers on their envelopes", async () => {
  const userId = await createUser();
  const envelopeId = await createDraft(userId);
  const gone = await addCompanySigner("gone", "Gina Gone");

  await replaceDraftEnvelopeSigners(
    userId,
    envelopeId,
    {
      signers: [
        { companySignerId: gone.id, email: gone.email, name: gone.name },
      ],
    },
    database,
  );
  await database.query(`delete from company_signers where id = $1`, [gone.id]);

  assert.deepEqual(
    (await storedSigners(envelopeId)).map((row) => [
      row.name,
      row.email,
      row.company_signer_id,
    ]),
    [[gone.name, gone.email, null]],
  );
});

test("the public API adds no company signer", async () => {
  const userId = await createUser();
  const email = `${userId}@example.test`;

  await addCompanySigner("api", "Avery Default", { isDefault: true });

  const { summary } = await createApiKey(
    { email, userId },
    { expiresInDays: null, name: "Billing app", scope: "write" },
    database,
  );
  const envelope = await createEnvelopeForApi(
    {
      apiKeyId: summary.id,
      email,
      ipAddress: "203.0.113.7",
      name: "Billing App",
      userAgent: "billing-app/1.0",
      userId,
    },
    apiCreateEnvelopeSchema.parse({
      fields: [
        {
          height: 0.05,
          page: 1,
          signer: "client",
          type: "signature",
          width: 0.3,
          x: 0.1,
          y: 0.8,
        },
      ],
      signers: [
        { email: "client@example.test", name: "Casey Client", ref: "client" },
      ],
      title: "Service agreement",
    }),
    { body: sourcePdf, contentType: "application/pdf", filename: "a.pdf" },
    database,
  );

  assert.deepEqual(
    (await storedSigners(envelope.id)).map((row) => [
      row.email,
      row.company_signer_id,
    ]),
    [["client@example.test", null]],
  );
});
