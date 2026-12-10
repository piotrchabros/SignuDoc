import assert from "node:assert/strict";
import { test } from "node:test";

import {
  draftSignerSchema,
  missingOrganizationNameMessage,
  signerListSchema,
} from "./signer.ts";

const ann = { email: "ann@example.com", name: "Ann" };

test("a representative needs an organization name", () => {
  const result = draftSignerSchema.safeParse({
    ...ann,
    kind: "representative",
  });

  assert.equal(result.success, false);
  assert.equal(
    result.error?.issues[0]?.message,
    missingOrganizationNameMessage,
  );
  assert.equal(
    draftSignerSchema.safeParse({
      ...ann,
      kind: "representative",
      organizationName: "   ",
    }).success,
    false,
  );
  assert.equal(
    signerListSchema.safeParse([{ ...ann, kind: "representative" }]).success,
    false,
  );
});

test("a representative with an organization, and a person, are accepted", () => {
  assert.deepEqual(
    draftSignerSchema.parse({
      ...ann,
      kind: "representative",
      organizationName: " Acme Ltd ",
      organizationRole: "CEO",
    }),
    {
      ...ann,
      kind: "representative",
      organizationName: "Acme Ltd",
      organizationRole: "CEO",
    },
  );
  assert.equal(draftSignerSchema.safeParse(ann).success, true);
  assert.equal(
    draftSignerSchema.safeParse({ ...ann, kind: "person" }).success,
    true,
  );
  assert.equal(
    draftSignerSchema.safeParse({ ...ann, kind: "company" }).success,
    false,
  );
});
