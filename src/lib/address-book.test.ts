import assert from "node:assert/strict";
import { test } from "node:test";

import { addressBookContactInputSchema } from "./address-book.ts";

const base = { email: "ada@example.com", name: "Ada" };

test("a contact is a person by default, with no organization", () => {
  const parsed = addressBookContactInputSchema.parse(base);

  assert.equal(parsed.kind, "person");
  assert.equal(parsed.organizationName, null);
  assert.equal(parsed.organizationRole, null);
  assert.equal(parsed.company, null);
});

test("company is accepted as another name for organizationName", () => {
  const parsed = addressBookContactInputSchema.parse({
    ...base,
    company: " Acme ",
  });

  assert.equal(parsed.organizationName, "Acme");
  assert.equal(parsed.company, "Acme");
});

test("organizationName wins over company, and both columns get it", () => {
  const parsed = addressBookContactInputSchema.parse({
    ...base,
    company: "Old",
    organizationName: "New",
  });

  assert.equal(parsed.organizationName, "New");
  assert.equal(parsed.company, "New");
});

test("a representative needs an organization", () => {
  assert.equal(
    addressBookContactInputSchema.safeParse({
      ...base,
      kind: "representative",
      organizationName: "  ",
    }).success,
    false,
  );
  assert.equal(
    addressBookContactInputSchema.safeParse({
      ...base,
      company: "Acme",
      kind: "representative",
      organizationRole: "CFO",
    }).success,
    true,
  );
});

test("an unknown kind and over-long values are refused", () => {
  assert.equal(
    addressBookContactInputSchema.safeParse({ ...base, kind: "bot" }).success,
    false,
  );
  assert.equal(
    addressBookContactInputSchema.safeParse({
      ...base,
      organizationRole: "x".repeat(121),
    }).success,
    false,
  );
});
