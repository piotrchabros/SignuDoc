import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";

import { PDFDocument } from "pdf-lib";
import type pg from "pg";

import {
  createContact,
  listVisibleContacts,
  suggestContacts,
  updateContact,
} from "./address-book.ts";
import { openTestDatabase } from "./db/test-database.ts";
import {
  copyEnvelopeToDraft,
  createDraftEnvelope,
  getDraftSignerStepDataForUser,
  replaceDraftEnvelopeSigners,
} from "./envelopes.ts";
import { missingOrganizationNameMessage } from "./schemas/signer.ts";
import {
  createStorageService,
  type StorageService,
} from "./services/storage.ts";
import {
  invalidateSettingsCache,
  readStoredSettings,
  saveSettings,
} from "./settings.ts";

// Signer kinds against a real Postgres: a signer is a person unless said
// otherwise, a representative needs an organization, a signer added from a
// company signer represents the organization named in settings, and
// contacts keep the same three fields. Run with `npm run test:db`.

let database: pg.Pool;
let workDir: string;
let storageService: StorageService;
let sourcePdf: Uint8Array;
const createdUsers: string[] = [];
const createdCompanySigners: string[] = [];
// The install's default company signer and organization name before these
// tests, given back afterwards.
let previousDefaultId: string | null = null;
let hadSettings = false;
let previousOrganizationName: string | null = null;
// A word only these tests have in their addresses.
const marker = `sk${randomUUID().slice(0, 8)}`;

before(async () => {
  database = await openTestDatabase();
  globalThis.__signudocPgPool = database;
  workDir = await mkdtemp(path.join(tmpdir(), "signudoc-signer-kind-"));
  storageService = createStorageService({
    env: { STORAGE_DRIVER: "local", STORAGE_LOCAL_DIR: workDir },
  });

  const pdf = await PDFDocument.create();

  pdf.addPage([612, 792]);
  sourcePdf = await pdf.save();

  const previousDefault = await database.query<{ id: string }>(
    `select id from company_signers where is_default`,
  );
  const settings = await readStoredSettings(database);

  previousDefaultId = previousDefault.rows[0]?.id ?? null;
  hadSettings = settings !== null;
  previousOrganizationName = settings?.organizationName ?? null;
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

  if (hadSettings) {
    await saveSettings(
      { organizationName: previousOrganizationName },
      database,
    );
  } else {
    // There were no settings before: leave none behind.
    await database.query(`delete from public.app_settings`);
    invalidateSettingsCache();
  }

  await database.end();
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
  options: { addDefaultCompanySigner?: boolean } = {},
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

/** Each signer's kind as stored: [name, kind, organization, role]. */
async function storedKinds(envelopeId: string) {
  const result = await database.query<{
    kind: string;
    name: string;
    organization_name: string | null;
    organization_role: string | null;
  }>(
    `
      select name, kind, organization_name, organization_role
      from signers where envelope_id = $1 order by sign_order
    `,
    [envelopeId],
  );

  return result.rows.map((row) => [
    row.name,
    row.kind,
    row.organization_name,
    row.organization_role,
  ]);
}

function insertSigner(
  envelopeId: string,
  extra: {
    kind?: string;
    organizationName?: string | null;
    organizationRole?: string | null;
  } = {},
) {
  const id = randomUUID();
  const columns = ["id", "envelope_id", "name", "email", "sign_order"];
  const values: unknown[] = [
    id,
    envelopeId,
    "Riley Recipient",
    `${id}@example.test`,
    1,
  ];

  for (const [column, value] of [
    ["kind", extra.kind],
    ["organization_name", extra.organizationName],
    ["organization_role", extra.organizationRole],
  ] as const) {
    if (value !== undefined) {
      columns.push(column);
      values.push(value);
    }
  }

  return database.query(
    `
      insert into signers (${columns.join(", ")})
      values (${values.map((_, index) => `$${String(index + 1)}`).join(", ")})
    `,
    values,
  );
}

test("a signer is a person unless the row says otherwise", async () => {
  const userId = await createUser();
  const envelopeId = await createDraft(userId);

  await insertSigner(envelopeId);

  assert.deepEqual(await storedKinds(envelopeId), [
    ["Riley Recipient", "person", null, null],
  ]);
});

test("the database refuses a representative without an organization", async () => {
  const userId = await createUser();
  const envelopeId = await createDraft(userId);

  await assert.rejects(
    insertSigner(envelopeId, { kind: "representative" }),
    /signers_representative_org/,
  );
  await assert.rejects(
    insertSigner(envelopeId, {
      kind: "representative",
      organizationName: "   ",
    }),
    /signers_representative_org/,
  );
  await assert.rejects(
    insertSigner(envelopeId, { kind: "company" }),
    /signers_kind_check/,
  );
  await assert.rejects(
    insertSigner(envelopeId, {
      kind: "representative",
      organizationName: "A".repeat(161),
    }),
    /signers_organization_name_check/,
  );
  await assert.rejects(
    insertSigner(envelopeId, {
      kind: "representative",
      organizationName: "Acme",
      organizationRole: "R".repeat(121),
    }),
    /signers_organization_role_check/,
  );

  await insertSigner(envelopeId, {
    kind: "representative",
    organizationName: "Acme Sp. z o.o.",
  });
  assert.deepEqual(await storedKinds(envelopeId), [
    ["Riley Recipient", "representative", "Acme Sp. z o.o.", null],
  ]);
});

test("saving signers stores the kind fields, and clears them for a person", async () => {
  const userId = await createUser();
  const envelopeId = await createDraft(userId);
  const saved = await replaceDraftEnvelopeSigners(
    userId,
    envelopeId,
    {
      signers: [
        {
          email: "riley@example.test",
          kind: "representative",
          name: "Riley Recipient",
          organizationName: "  Acme Sp. z o.o. ",
          organizationRole: "Prezes zarządu",
        },
        {
          email: "casey@example.test",
          kind: "representative",
          name: "Casey Second",
          organizationName: "Borealis Ltd",
        },
        // A person, whatever organization was sent with them.
        {
          email: "pat@example.test",
          kind: "person",
          name: "Pat Person",
          organizationName: "Ignored Inc",
          organizationRole: "Ignored",
        },
        { email: "noel@example.test", name: "Noel Nokind" },
      ],
    },
    database,
  );

  assert.deepEqual(await storedKinds(envelopeId), [
    ["Riley Recipient", "representative", "Acme Sp. z o.o.", "Prezes zarządu"],
    ["Casey Second", "representative", "Borealis Ltd", null],
    ["Pat Person", "person", null, null],
    ["Noel Nokind", "person", null, null],
  ]);
  assert.deepEqual(
    saved.signers.map((signer) => [
      signer.kind,
      signer.organizationName,
      signer.organizationRole,
    ]),
    [
      ["representative", "Acme Sp. z o.o.", "Prezes zarządu"],
      ["representative", "Borealis Ltd", null],
      ["person", null, null],
      ["person", null, null],
    ],
  );

  const step = await getDraftSignerStepDataForUser(
    userId,
    envelopeId,
    database,
  );

  assert.deepEqual(
    step?.signers.map((signer) => [
      signer.kind,
      signer.organizationName,
      signer.organizationRole,
    ]),
    [
      ["representative", "Acme Sp. z o.o.", "Prezes zarządu"],
      ["representative", "Borealis Ltd", null],
      ["person", null, null],
      ["person", null, null],
    ],
  );

  // The same rows saved again: Riley is now a person and Pat represents.
  await replaceDraftEnvelopeSigners(
    userId,
    envelopeId,
    {
      signers: [
        {
          email: "riley@example.test",
          id: saved.signers[0]!.id,
          name: "Riley Recipient",
          organizationName: "Acme Sp. z o.o.",
          organizationRole: "Prezes zarządu",
        },
        {
          email: "pat@example.test",
          id: saved.signers[2]!.id,
          kind: "representative",
          name: "Pat Person",
          organizationName: "Cedar LLC",
          organizationRole: "Director",
        },
      ],
    },
    database,
  );

  assert.deepEqual(await storedKinds(envelopeId), [
    ["Riley Recipient", "person", null, null],
    ["Pat Person", "representative", "Cedar LLC", "Director"],
  ]);
});

test("a representative without an organization is refused before anything is saved", async () => {
  const userId = await createUser();
  const envelopeId = await createDraft(userId);

  await assert.rejects(
    replaceDraftEnvelopeSigners(
      userId,
      envelopeId,
      {
        signers: [
          {
            email: "riley@example.test",
            kind: "representative",
            name: "Riley Recipient",
            organizationName: "  ",
          },
        ],
      },
      database,
    ),
    (error: unknown) =>
      error instanceof Error &&
      error.message.includes(missingOrganizationNameMessage),
  );
  assert.deepEqual(await storedKinds(envelopeId), []);
});

test("a copy keeps each signer's kind", async () => {
  const userId = await createUser();
  const envelopeId = await createDraft(userId);

  await replaceDraftEnvelopeSigners(
    userId,
    envelopeId,
    {
      signers: [
        {
          email: "riley@example.test",
          kind: "representative",
          name: "Riley Recipient",
          organizationName: "Acme Sp. z o.o.",
          organizationRole: "Prokurent",
        },
        { email: "pat@example.test", name: "Pat Person" },
      ],
    },
    database,
  );
  await database.query(
    `update envelopes set status = 'voided', voided_at = $2 where id = $1`,
    [envelopeId, Math.floor(Date.now() / 1000)],
  );

  const copied = await copyEnvelopeToDraft(userId, envelopeId, {
    database,
    storageService,
  });

  assert.deepEqual(await storedKinds(copied.id), [
    ["Riley Recipient", "representative", "Acme Sp. z o.o.", "Prokurent"],
    ["Pat Person", "person", null, null],
  ]);
});

test("a company signer represents the organization named in settings, with their job title", async () => {
  const userId = await createUser();
  const dana = await addCompanySigner("dana", "Dana Director", {
    isDefault: true,
    jobTitle: "Managing Director",
  });
  const carla = await addCompanySigner("carla", "Carla Countersign");

  await saveSettings({ organizationName: "Harbour Estates Ltd" }, database);

  try {
    // The default one, added to a new draft.
    const withDefault = await createDraft(userId, {
      addDefaultCompanySigner: true,
    });

    assert.deepEqual(await storedKinds(withDefault), [
      [dana.name, "representative", "Harbour Estates Ltd", "Managing Director"],
    ]);

    const step = await getDraftSignerStepDataForUser(
      userId,
      withDefault,
      database,
    );

    assert.equal(step?.organizationName, "Harbour Estates Ltd");

    // One picked on the signers step: what was sent for the kind is not
    // used, and one without a job title has no role.
    const picked = await createDraft(userId);
    const saved = await replaceDraftEnvelopeSigners(
      userId,
      picked,
      {
        signers: [
          { email: "riley@example.test", name: "Riley Recipient" },
          {
            companySignerId: dana.id,
            email: dana.email,
            kind: "representative",
            name: dana.name,
            organizationName: "Someone Else Inc",
            organizationRole: "Intern",
          },
          { companySignerId: carla.id, email: carla.email, name: carla.name },
        ],
      },
      database,
    );

    assert.deepEqual(await storedKinds(picked), [
      ["Riley Recipient", "person", null, null],
      [dana.name, "representative", "Harbour Estates Ltd", "Managing Director"],
      [carla.name, "representative", "Harbour Estates Ltd", null],
    ]);
    assert.deepEqual(
      saved.signers.map((signer) => signer.kind),
      ["person", "representative", "representative"],
    );
  } finally {
    await saveSettings({ organizationName: null }, database);
  }
});

test("without an organization name in settings a company signer signs as a person", async () => {
  const userId = await createUser();
  const dana = await addCompanySigner("solo", "Dana Director", {
    isDefault: true,
    jobTitle: "Managing Director",
  });

  await saveSettings({ organizationName: null }, database);

  const withDefault = await createDraft(userId, {
    addDefaultCompanySigner: true,
  });

  assert.deepEqual(await storedKinds(withDefault), [
    [dana.name, "person", null, null],
  ]);

  const picked = await createDraft(userId);

  await replaceDraftEnvelopeSigners(
    userId,
    picked,
    {
      signers: [
        {
          companySignerId: dana.id,
          email: dana.email,
          kind: "representative",
          name: dana.name,
          organizationName: "Someone Else Inc",
        },
      ],
    },
    database,
  );

  assert.deepEqual(await storedKinds(picked), [
    [dana.name, "person", null, null],
  ]);
  assert.equal(
    (await getDraftSignerStepDataForUser(userId, picked, database))
      ?.organizationName,
    null,
  );
});

test("a contact keeps its kind, organization and role", async () => {
  const userId = await createUser();
  const created = await createContact(
    userId,
    {
      email: `rep.${marker}@example.test`,
      kind: "representative",
      name: `Rita ${marker}`,
      organizationName: "  Acme Sp. z o.o. ",
      organizationRole: "Prezes zarządu",
    },
    database,
  );

  assert.equal(created.kind, "representative");
  assert.equal(created.organizationName, "Acme Sp. z o.o.");
  assert.equal(created.organizationRole, "Prezes zarządu");
  // The old column is written too, so a rollback still shows it.
  assert.equal(created.company, "Acme Sp. z o.o.");

  // The old name for the organization is still taken, and the kind is a
  // person when none is given.
  const plain = await createContact(
    userId,
    {
      company: "Borealis Ltd",
      email: `plain.${marker}@example.test`,
      name: `Paul ${marker}`,
    },
    database,
  );

  assert.equal(plain.kind, "person");
  assert.equal(plain.organizationName, "Borealis Ltd");
  assert.equal(plain.organizationRole, null);

  const stored = await database.query<{
    company: string | null;
    kind: string;
    organization_name: string | null;
    organization_role: string | null;
  }>(
    `
      select kind, organization_name, organization_role, company
      from address_book_contacts where id = $1
    `,
    [created.id],
  );

  assert.deepEqual(stored.rows[0], {
    company: "Acme Sp. z o.o.",
    kind: "representative",
    organization_name: "Acme Sp. z o.o.",
    organization_role: "Prezes zarządu",
  });

  const updated = await updateContact(
    userId,
    created.id,
    {
      email: `rep.${marker}@example.test`,
      kind: "person",
      name: `Rita ${marker}`,
      organizationName: "",
      organizationRole: "",
    },
    database,
  );

  assert.equal(updated.kind, "person");
  assert.equal(updated.organizationName, null);
  assert.equal(updated.organizationRole, null);
  assert.equal(updated.company, null);

  const again = await updateContact(
    userId,
    created.id,
    {
      email: `rep.${marker}@example.test`,
      kind: "representative",
      name: `Rita ${marker}`,
      organizationName: "Cedar LLC",
      organizationRole: "Director",
    },
    database,
  );

  assert.deepEqual(
    [again.kind, again.organizationName, again.organizationRole],
    ["representative", "Cedar LLC", "Director"],
  );

  // A search finds a contact by its organization, and a suggestion carries
  // the kind fields for the signers step to fill in.
  assert.deepEqual(
    (await listVisibleContacts(userId, { query: "Cedar LLC" }, database)).map(
      (contact) => contact.id,
    ),
    [created.id],
  );

  const suggested = await suggestContacts(userId, `rep.${marker}`, 8, database);

  assert.deepEqual(
    suggested.map((contact) => [
      contact.id,
      contact.kind,
      contact.organizationName,
      contact.organizationRole,
    ]),
    [[created.id, "representative", "Cedar LLC", "Director"]],
  );
});

test("a representative contact without an organization is refused", async () => {
  const userId = await createUser();

  await assert.rejects(
    createContact(
      userId,
      {
        email: `norg.${marker}@example.test`,
        kind: "representative",
        name: `Nora ${marker}`,
      },
      database,
    ),
    (error: unknown) =>
      error instanceof Error &&
      error.message.includes(missingOrganizationNameMessage),
  );

  // The database says the same to anything that gets past the form.
  await assert.rejects(
    database.query(
      `
        insert into address_book_contacts (
          id, user_id, name, email, kind, created_at, updated_at
        ) values ($1, $2, 'Nora', $3, 'representative', 1, 1)
      `,
      [randomUUID(), userId, `norg.${marker}@example.test`],
    ),
    /address_book_contacts_representative_org/,
  );
});

test("the migration copies a contact's company to its organization name", async () => {
  const userId = await createUser();
  const insert = async (
    company: string | null,
    organization: string | null,
  ) => {
    const id = randomUUID();

    // As a version before the migration wrote it: the company only.
    await database.query(
      `
        insert into address_book_contacts (
          id, user_id, name, email, company, organization_name, created_at,
          updated_at
        ) values ($1, $2, 'Olga Older', $3, $4, $5, 1, 1)
      `,
      [id, userId, `${id}@example.test`, company, organization],
    );

    return id;
  };
  const withCompany = await insert("Old Mill Ltd", null);
  const withBoth = await insert("Old Mill Ltd", "New Mill Ltd");
  const withNeither = await insert(null, null);

  // The migration is written to be run again without harm.
  await database.query(
    await readFile(
      path.join(
        import.meta.dirname,
        "../../db/migrations/20261207100000_signer_kind.sql",
      ),
      "utf8",
    ),
  );

  const rows = await database.query<{
    id: string;
    kind: string;
    organization_name: string | null;
  }>(
    `select id, kind, organization_name from address_book_contacts where id = any($1)`,
    [[withCompany, withBoth, withNeither]],
  );
  const byId = new Map(rows.rows.map((row) => [row.id, row]));

  assert.equal(byId.get(withCompany)?.organization_name, "Old Mill Ltd");
  assert.equal(byId.get(withBoth)?.organization_name, "New Mill Ltd");
  assert.equal(byId.get(withNeither)?.organization_name, null);
  // Having a company does not make someone a representative.
  assert.deepEqual(
    [...byId.values()].map((row) => row.kind),
    ["person", "person", "person"],
  );
});
