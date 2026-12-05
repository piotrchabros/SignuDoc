import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";

import type pg from "pg";

import {
  AddressBookError,
  createContact,
  deleteContact,
  listVisibleContacts,
  suggestContacts,
  updateContact,
} from "./address-book.ts";
import { openTestDatabase } from "./db/test-database.ts";
import { addTeamMember, createTeam } from "./teams.ts";

// Who sees and who changes a contact in the address book, against a real
// Postgres. The owner does everything with their own. Someone on a team
// with them sees it but changes nothing, and anyone else does not see it at
// all. Run with `npm run test:db`.

let database: pg.Pool;
const createdUsers: string[] = [];
const createdTeams: string[] = [];

type Account = { email: string; id: string };

let owner: Account;
let teammate: Account;
let outsider: Account;
let admin: Account;
// A word only these contacts have, so searches can be narrowed to them
// whatever else the shared test database holds.
const marker = `ab${randomUUID().slice(0, 8)}`;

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

  return { email, id };
}

function contactEmail(label: string): string {
  return `${label}.${marker}@example.test`;
}

async function rejectsWith(promise: Promise<unknown>, statusCode: number) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof AddressBookError);
    assert.equal(error.statusCode, statusCode);
    return true;
  });
}

before(async () => {
  database = await openTestDatabase();
  globalThis.__signudocPgPool = database;

  owner = await createAccount("user");
  teammate = await createAccount("user");
  outsider = await createAccount("user");
  admin = await createAccount("admin");

  const actor = { email: admin.email, userId: admin.id };
  const team = await createTeam(actor, { name: `Sales ${marker}` }, database);

  createdTeams.push(team.id);
  await addTeamMember(actor, team.id, { email: owner.email }, database);
  await addTeamMember(actor, team.id, { email: teammate.email }, database);
});

after(async () => {
  await database.query(`delete from teams where id = any($1)`, [createdTeams]);
  await database.query(`delete from public."user" where id = any($1)`, [
    createdUsers,
  ]);
  await database.end();
});

test("the owner saves, changes and deletes a contact", async () => {
  const created = await createContact(
    owner.id,
    {
      company: "  Acme  ",
      email: contactEmail("dana"),
      name: `Dana ${marker}`,
      phone: "",
    },
    database,
  );

  assert.equal(created.name, `Dana ${marker}`);
  assert.equal(created.company, "Acme");
  assert.equal(created.phone, null);
  assert.equal(created.ownerUserId, owner.id);
  assert.equal(created.editable, true);
  assert.equal(typeof created.updatedAt, "number");

  const updated = await updateContact(
    owner.id,
    created.id,
    {
      company: null,
      email: contactEmail("dana.new"),
      name: `Dana Q ${marker}`,
      phone: "+48 (12) 345-67.89",
    },
    database,
  );

  assert.equal(updated.id, created.id);
  assert.equal(updated.email, contactEmail("dana.new"));
  assert.equal(updated.company, null);
  assert.equal(updated.phone, "+48 (12) 345-67.89");
  assert.deepEqual(
    (await listVisibleContacts(owner.id, { query: "dana.new" }, database)).map(
      (contact) => contact.id,
    ),
    [created.id],
  );

  await deleteContact(owner.id, created.id, database);
  assert.deepEqual(
    await listVisibleContacts(owner.id, { query: "dana" }, database),
    [],
  );
  await rejectsWith(deleteContact(owner.id, created.id, database), 404);
});

test("bad input is refused", async () => {
  await rejectsWith(
    createContact(owner.id, { email: "nope", name: "Nope" }, database),
    400,
  );
  await rejectsWith(
    createContact(
      owner.id,
      { email: contactEmail("blank"), name: "   " },
      database,
    ),
    400,
  );
  await rejectsWith(
    createContact(
      owner.id,
      { email: contactEmail("phone"), name: "Phone", phone: "call me" },
      database,
    ),
    400,
  );
});

test("an email address already saved, whatever its case, is a 409 that carries it", async () => {
  const first = await createContact(
    owner.id,
    { email: contactEmail("erin"), name: `Erin ${marker}` },
    database,
  );

  await assert.rejects(
    createContact(
      owner.id,
      { email: contactEmail("erin").toUpperCase(), name: "Erin again" },
      database,
    ),
    (error: unknown) => {
      assert.ok(error instanceof AddressBookError);
      assert.equal(error.statusCode, 409);
      assert.equal(error.existing?.id, first.id);
      return true;
    },
  );

  const second = await createContact(
    owner.id,
    { email: contactEmail("frank"), name: `Frank ${marker}` },
    database,
  );

  await assert.rejects(
    updateContact(
      owner.id,
      second.id,
      { email: contactEmail("erin"), name: "Frank" },
      database,
    ),
    (error: unknown) => {
      assert.ok(error instanceof AddressBookError);
      assert.equal(error.statusCode, 409);
      assert.equal(error.existing?.id, first.id);
      return true;
    },
  );

  // Someone else may save the same person.
  const teammates = await createContact(
    teammate.id,
    { email: contactEmail("erin"), name: `Erin ${marker}` },
    database,
  );

  assert.equal(teammates.ownerUserId, teammate.id);
});

test("a teammate sees a contact but cannot change it, and nobody else sees it", async () => {
  const contact = await createContact(
    owner.id,
    { email: contactEmail("gale"), name: `Gale ${marker}` },
    database,
  );

  const seen = await listVisibleContacts(
    teammate.id,
    { query: "gale" },
    database,
  );

  assert.deepEqual(
    seen.map((row) => [row.id, row.editable, row.ownerUserId]),
    [[contact.id, false, owner.id]],
  );
  assert.ok(seen[0]?.ownerName?.startsWith("Person "));
  assert.deepEqual(
    await listVisibleContacts(
      teammate.id,
      { query: "gale", scope: "mine" },
      database,
    ),
    [],
  );

  await rejectsWith(
    updateContact(
      teammate.id,
      contact.id,
      { email: contactEmail("gale"), name: "Taken over" },
      database,
    ),
    404,
  );
  await rejectsWith(deleteContact(teammate.id, contact.id, database), 404);

  for (const viewer of [outsider, admin]) {
    assert.deepEqual(
      await listVisibleContacts(viewer.id, { query: marker }, database),
      [],
    );
    assert.deepEqual(await suggestContacts(viewer.id, marker, 8, database), []);
    await rejectsWith(deleteContact(viewer.id, contact.id, database), 404);
  }

  const unchanged = await listVisibleContacts(
    owner.id,
    { query: "gale" },
    database,
  );

  assert.equal(unchanged[0]?.name, `Gale ${marker}`);
});

test("a search takes % _ and \\ literally", async () => {
  const plain = await createContact(
    owner.id,
    { email: contactEmail("plain"), name: `Plain ${marker}` },
    database,
  );
  const percent = await createContact(
    owner.id,
    { company: "100% Co", email: contactEmail("pct"), name: `Pct ${marker}` },
    database,
  );
  const underscore = await createContact(
    owner.id,
    { email: contactEmail("under"), name: `Under_score ${marker}` },
    database,
  );
  const backslash = await createContact(
    owner.id,
    { email: contactEmail("slash"), name: `Back\\slash ${marker}` },
    database,
  );

  async function found(query: string) {
    const ids = (
      await listVisibleContacts(owner.id, { query, scope: "mine" }, database)
    ).map((row) => row.id);

    return [plain.id, percent.id, underscore.id, backslash.id].filter((id) =>
      ids.includes(id),
    );
  }

  assert.deepEqual(await found("%"), [percent.id]);
  assert.deepEqual(await found("_"), [underscore.id]);
  assert.deepEqual(await found("\\"), [backslash.id]);
  assert.deepEqual(await found("PLAIN"), [plain.id]);
  assert.deepEqual(
    (await suggestContacts(owner.id, "%", 50, database))
      .map((row) => row.id)
      .filter((id) => id === percent.id || id === plain.id),
    [percent.id],
  );
});

test("suggestions give one per email address, the viewer's own first", async () => {
  const query = `sug${marker}`;
  // Only a teammate has this one.
  const theirs = await createContact(
    owner.id,
    { email: `amy.${query}@example.test`, name: `Amy ${query}` },
    database,
  );
  // Both have this one, with the email in another case.
  await createContact(
    owner.id,
    { email: `zed.${query}@example.test`, name: `Zed ${query}` },
    database,
  );
  const mine = await createContact(
    teammate.id,
    { email: `ZED.${query}@example.test`, name: `Zed mine ${query}` },
    database,
  );

  const suggested = await suggestContacts(teammate.id, query, 8, database);

  assert.deepEqual(
    suggested.map((row) => [row.id, row.editable]),
    [
      [mine.id, true],
      [theirs.id, false],
    ],
  );
  assert.equal(
    (await suggestContacts(teammate.id, query, 1, database)).length,
    1,
  );
});

test("deleting an account deletes its contacts", async () => {
  const leaver = await createAccount("user");
  const contact = await createContact(
    leaver.id,
    { email: contactEmail("left"), name: `Left ${marker}` },
    database,
  );

  await database.query(`delete from public."user" where id = $1`, [leaver.id]);

  const remaining = await database.query(
    `select 1 from address_book_contacts where id = $1`,
    [contact.id],
  );

  assert.equal(remaining.rowCount, 0);
});
