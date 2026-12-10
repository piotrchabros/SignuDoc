import assert from "node:assert/strict";
import { test } from "node:test";

import { getSigningDoneRedirectPath, SigningAccessError } from "./signing.ts";

test("the done page is told the language only when it is not English", () => {
  const english = new URL(
    getSigningDoneRedirectPath("tok", "Lease", false, "en"),
    "http://localhost",
  );
  const polish = new URL(
    getSigningDoneRedirectPath("tok", "Lease", true, "pl"),
    "http://localhost",
  );

  assert.equal(english.pathname, "/sign/tok/done");
  assert.equal(english.searchParams.get("title"), "Lease");
  assert.equal(english.searchParams.has("lang"), false);
  assert.equal(polish.searchParams.get("lang"), "pl");
  assert.equal(polish.searchParams.get("approved"), "1");
  assert.equal(
    new URL(
      getSigningDoneRedirectPath("tok", "Lease"),
      "http://localhost",
    ).searchParams.has("lang"),
    false,
  );
});

test("a signing access error carries the envelope's language", () => {
  const unknown = new SigningAccessError("expired");
  const polish = new SigningAccessError("voided", undefined, "pl");

  assert.equal(unknown.language, "en");
  assert.equal(unknown.statusCode, 410);
  assert.equal(polish.language, "pl");
  assert.equal(polish.state, "voided");
  assert.equal(polish.message, "This envelope has been voided.");
});
