import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";

import type pg from "pg";

import { createContact } from "./address-book.ts";
import { openTestDatabase } from "./db/test-database.ts";
import { eraseSignerData, exportSignerData } from "./signer-data.ts";

// A signer data request covers the address books people saved the signer
// to: an export lists each entry with who saved it and when, and an erasure
// deletes them. Run with `npm run test:db`.

let database: pg.Pool;
const createdUsers: string[] = [];

before(async () => {
  database = await openTestDatabase();
});

after(async () => {
  await database.query(`delete from public."user" where id = any($1)`, [
    createdUsers,
  ]);
  await database.end();
});

async function createUser() {
  const id = randomUUID();
  const email = `${id}@example.test`;

  createdUsers.push(id);
  await database.query(
    `insert into public."user" (id, name, email, role) values ($1, $2, $3, 'user')`,
    [id, `User ${id.slice(0, 4)}`, email],
  );

  return { email, id };
}

test("a signer's address book entries are exported, then erased", async () => {
  const first = await createUser();
  const second = await createUser();
  const email = `${randomUUID()}@example.test`;
  const other = `${randomUUID()}@example.test`;

  await createContact(
    first.id,
    {
      company: "Acme",
      email,
      kind: "representative",
      name: "Sam Signer",
      organizationRole: "Procurement lead",
      phone: "+1 555 0100",
    },
    database,
  );
  await createContact(
    second.id,
    { email: email.toUpperCase(), name: "Sam" },
    database,
  );
  await createContact(first.id, { email: other, name: "Someone" }, database);

  const exported = await exportSignerData(email, database);

  assert.deepEqual(
    exported.addressBook
      .map((entry) => [entry.ownerEmail, entry.name, entry.company])
      .sort(),
    [
      [first.email, "Sam Signer", "Acme"],
      [second.email, "Sam", null],
    ].sort(),
  );
  assert.ok(
    exported.addressBook.every(
      (entry) => typeof entry.savedAt === "number" && entry.savedAt > 0,
    ),
  );

  // Each entry says whether the signer was saved as a person or as someone
  // who represents an organization.
  assert.deepEqual(
    exported.addressBook
      .map((entry) => [
        entry.ownerEmail,
        entry.kind,
        entry.organizationName,
        entry.organizationRole,
      ])
      .sort(),
    [
      [first.email, "representative", "Acme", "Procurement lead"],
      [second.email, "person", null, null],
    ].sort(),
  );

  await eraseSignerData(email, email, database);

  assert.deepEqual((await exportSignerData(email, database)).addressBook, []);
  assert.equal((await exportSignerData(other, database)).addressBook.length, 1);
});
