import assert from "node:assert/strict";
import { test } from "node:test";

import { missingOrganizationNameMessage } from "../schemas/signer.ts";
import { apiCreateEnvelopeSchema } from "./envelopes.ts";

function createInput(signer: Record<string, unknown> = {}) {
  return {
    fields: [
      {
        height: 0.05,
        page: 1,
        signer: "a",
        type: "signature",
        width: 0.2,
        x: 0.1,
        y: 0.1,
      },
    ],
    signers: [{ email: "ada@example.com", name: "Ada", ref: "a", ...signer }],
    title: "Lease",
  };
}

test("the language, signature card and signer kind are optional", () => {
  const parsed = apiCreateEnvelopeSchema.parse(createInput());

  assert.equal(parsed.signerLanguage, undefined);
  assert.equal(parsed.signatureCard, undefined);
  assert.equal(parsed.signers[0]?.kind, undefined);
});

test("a language, signature card and representative are accepted", () => {
  const parsed = apiCreateEnvelopeSchema.parse({
    ...createInput({
      kind: "representative",
      organizationName: " Acme sp. z o.o. ",
      organizationRole: "Prezes zarządu",
    }),
    signatureCard: false,
    signerLanguage: "pl",
  });

  assert.equal(parsed.signerLanguage, "pl");
  assert.equal(parsed.signatureCard, false);
  assert.equal(parsed.signers[0]?.kind, "representative");
  assert.equal(parsed.signers[0]?.organizationName, "Acme sp. z o.o.");
  assert.equal(parsed.signers[0]?.organizationRole, "Prezes zarządu");
});

test("a representative without an organization is refused", () => {
  for (const organizationName of [undefined, "", "   "]) {
    const result = apiCreateEnvelopeSchema.safeParse(
      createInput({ kind: "representative", organizationName }),
    );

    assert.equal(result.success, false);
    assert.equal(
      result.error?.issues[0]?.message,
      missingOrganizationNameMessage,
    );
    assert.deepEqual(result.error?.issues[0]?.path, [
      "signers",
      0,
      "organizationName",
    ]);
  }
});

test("an unknown language or signer kind is refused", () => {
  assert.equal(
    apiCreateEnvelopeSchema.safeParse({
      ...createInput(),
      signerLanguage: "de",
    }).success,
    false,
  );
  assert.equal(
    apiCreateEnvelopeSchema.safeParse(createInput({ kind: "company" })).success,
    false,
  );
});
