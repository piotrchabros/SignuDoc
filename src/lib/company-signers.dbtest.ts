import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";

import type pg from "pg";

import {
  CompanySignerError,
  createCompanySigner,
  deleteCompanySigner,
  getDefaultCompanySigner,
  listCompanySigners,
  updateCompanySigner,
} from "./company-signers.ts";
import { openTestDatabase } from "./db/test-database.ts";

// Company signers against a real Postgres: only an administrator changes
// them, an address appears once, and at most one is the default. Run with
// `npm run test:db`.

let database: pg.Pool;
const createdUsers: string[] = [];
// A word only these company signers have in their addresses, so the lists
// can be narrowed to them whatever else the shared test database holds.
const marker = `cs${randomUUID().slice(0, 8)}`;

type Account = { email: string; userId: string };

let admin: Account;
let member: Account;

async function createAccount(role: "admin" | "user"): Promise<Account> {
  const id = randomUUID();
  const email = `${id}@example.test`;

  createdUsers.push(id);
  await database.query(
    `
      insert into public."user" (id, name, email, "emailVerified", role)
      values ($1, $2, $3, true, $4)
    `,
    [id, `Person ${id.slice(0, 6)}`, email, role],
  );

  return { email, userId: id };
}

function address(local: string) {
  return `${local}.${marker}@example.test`;
}

async function ours() {
  return (await listCompanySigners(database)).filter((companySigner) =>
    companySigner.email.includes(marker),
  );
}

async function idOf(email: string) {
  const found = (await ours()).find(
    (companySigner) => companySigner.email === email,
  );

  assert.ok(found, `${email} is listed`);

  return found.id;
}

function isError(statusCode: number) {
  return (error: unknown) =>
    error instanceof CompanySignerError && error.statusCode === statusCode;
}

before(async () => {
  database = await openTestDatabase();
  globalThis.__signudocPgPool = database;
  admin = await createAccount("admin");
  member = await createAccount("user");
});

after(async () => {
  await database.query(`delete from company_signers where email like $1`, [
    `%${marker}%`,
  ]);
  await database.query(`delete from public."user" where id = any($1)`, [
    createdUsers,
  ]);
  await database.end();
});

test("only an administrator changes company signers", async () => {
  await assert.rejects(
    createCompanySigner(
      member,
      { email: address("refused"), name: "Refused" },
      database,
    ),
    isError(403),
  );
  assert.deepEqual(await ours(), []);

  await createCompanySigner(
    admin,
    { email: address("kept"), name: "Kept" },
    database,
  );

  const id = await idOf(address("kept"));

  await assert.rejects(
    updateCompanySigner(member, id, { name: "Changed" }, database),
    isError(403),
  );
  await assert.rejects(deleteCompanySigner(member, id, database), isError(403));
  assert.equal((await ours())[0]?.name, "Kept");

  await deleteCompanySigner(admin, id, database);
});

test("an address is a company signer once, whatever its case", async () => {
  await createCompanySigner(
    admin,
    { email: address("dana"), name: "Dana" },
    database,
  );
  await assert.rejects(
    createCompanySigner(
      admin,
      { email: address("DANA"), name: "Dana again" },
      database,
    ),
    (error: unknown) =>
      isError(409)(error) &&
      (error as Error).message === "That address is already a company signer.",
  );

  await createCompanySigner(
    admin,
    { email: address("eli"), name: "Eli" },
    database,
  );
  await assert.rejects(
    updateCompanySigner(
      admin,
      await idOf(address("eli")),
      { email: address("dana") },
      database,
    ),
    isError(409),
  );

  for (const companySigner of await ours()) {
    await deleteCompanySigner(admin, companySigner.id, database);
  }
});

test("one company signer at most is the default, listed first", async () => {
  await createCompanySigner(
    admin,
    {
      email: address("zoe"),
      isDefault: true,
      jobTitle: "Chief executive",
      name: "Zoe",
    },
    database,
  );
  await createCompanySigner(
    admin,
    { email: address("adam"), jobTitle: "  ", name: "Adam" },
    database,
  );
  await createCompanySigner(
    admin,
    { email: address("beth"), name: "Beth" },
    database,
  );

  assert.deepEqual(
    (await ours()).map(({ isDefault, jobTitle, name }) => ({
      isDefault,
      jobTitle,
      name,
    })),
    [
      { isDefault: true, jobTitle: "Chief executive", name: "Zoe" },
      { isDefault: false, jobTitle: null, name: "Adam" },
      { isDefault: false, jobTitle: null, name: "Beth" },
    ],
  );
  assert.equal((await getDefaultCompanySigner(database))?.name, "Zoe");

  // Making Beth the default takes it from Zoe in the same change.
  await updateCompanySigner(
    admin,
    await idOf(address("beth")),
    { isDefault: true },
    database,
  );
  assert.deepEqual(
    (await ours()).map(({ isDefault, name }) => ({ isDefault, name })),
    [
      { isDefault: true, name: "Beth" },
      { isDefault: false, name: "Adam" },
      { isDefault: false, name: "Zoe" },
    ],
  );

  const defaults = await database.query(
    `select id from company_signers where is_default`,
  );

  assert.equal(defaults.rowCount, 1);

  // A new default made with the company signer takes it too.
  await createCompanySigner(
    admin,
    { email: address("cara"), isDefault: true, name: "Cara" },
    database,
  );
  assert.equal((await getDefaultCompanySigner(database))?.name, "Cara");
  assert.equal((await ours()).filter((entry) => entry.isDefault).length, 1);

  // Changing other details leaves the rest as they were.
  const adam = await idOf(address("adam"));

  await updateCompanySigner(admin, adam, { jobTitle: "Counsel" }, database);
  assert.deepEqual(
    (await ours()).find((entry) => entry.id === adam),
    {
      email: address("adam"),
      id: adam,
      isDefault: false,
      jobTitle: "Counsel",
      name: "Adam",
    },
  );

  for (const companySigner of await ours()) {
    await deleteCompanySigner(admin, companySigner.id, database);
  }

  assert.deepEqual(await ours(), []);
});

test("a deleted company signer is gone", async () => {
  await createCompanySigner(
    admin,
    { email: address("gone"), isDefault: true, name: "Gone" },
    database,
  );

  const id = await idOf(address("gone"));

  await deleteCompanySigner(admin, id, database);
  assert.deepEqual(await ours(), []);
  assert.equal(await getDefaultCompanySigner(database), null);
  await assert.rejects(deleteCompanySigner(admin, id, database), isError(404));
  await assert.rejects(
    updateCompanySigner(admin, id, { name: "Back" }, database),
    isError(404),
  );
});

test("every change is in the install's audit trail", async () => {
  await createCompanySigner(
    admin,
    { email: address("audit"), name: "Audit" },
    database,
  );

  const id = await idOf(address("audit"));

  await updateCompanySigner(admin, id, { name: "Audit" }, database);
  await updateCompanySigner(
    admin,
    id,
    { isDefault: true, name: "Audited" },
    database,
  );
  await deleteCompanySigner(admin, id, database);

  const events = await database.query<{
    actor_user_id: string;
    event: string;
    metadata: Record<string, unknown>;
  }>(
    `
      select event, actor_user_id, metadata from system_audit_events
      where metadata->>'companySignerId' = $1
      order by sequence
    `,
    [id],
  );

  // Saving a company signer unchanged records nothing.
  assert.deepEqual(
    events.rows.map((row) => row.event),
    [
      "company_signer_created",
      "company_signer_updated",
      "company_signer_deleted",
    ],
  );
  assert.ok(events.rows.every((row) => row.actor_user_id === admin.userId));
  assert.deepEqual(
    {
      email: events.rows[1]?.metadata.email,
      isDefault: events.rows[1]?.metadata.isDefault,
      name: events.rows[1]?.metadata.name,
    },
    { email: address("audit"), isDefault: true, name: "Audited" },
  );
});
