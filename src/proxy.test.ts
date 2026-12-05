import assert from "node:assert/strict";
import test from "node:test";

import { resolveGoogleDriveSources } from "./lib/google-drive-csp.ts";

const DRIVE_ENV = {
  GOOGLE_API_KEY: "key",
  GOOGLE_APP_ID: "123",
  GOOGLE_CLIENT_ID: "client.apps.googleusercontent.com",
};

function withEnv<T>(env: Record<string, string | undefined>, run: () => T): T {
  const saved = Object.fromEntries(
    Object.keys(env).map((name) => [name, process.env[name]]),
  );
  const apply = (values: Record<string, string | undefined>) => {
    for (const [name, value] of Object.entries(values)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  };

  apply(env);
  try {
    return run();
  } finally {
    apply(saved);
  }
}

const NO_DRIVE_ENV = {
  GOOGLE_API_KEY: undefined,
  GOOGLE_APP_ID: undefined,
  GOOGLE_CLIENT_ID: undefined,
};

test("Drive sources apply only on the upload page", () => {
  withEnv(DRIVE_ENV, () => {
    assert.ok(resolveGoogleDriveSources("/envelopes/new"));
    assert.equal(resolveGoogleDriveSources("/envelopes"), null);
    assert.equal(resolveGoogleDriveSources("/envelopes/new/x"), null);
    assert.equal(resolveGoogleDriveSources("/dashboard"), null);
    assert.equal(resolveGoogleDriveSources("/sign/abc"), null);
  });
});

test("Drive sources need all three Google settings", () => {
  withEnv(NO_DRIVE_ENV, () => {
    assert.equal(resolveGoogleDriveSources("/envelopes/new"), null);
  });
  withEnv({ ...DRIVE_ENV, GOOGLE_APP_ID: undefined }, () => {
    assert.equal(resolveGoogleDriveSources("/envelopes/new"), null);
  });
});

test("Drive sources name the Picker and sign-in hosts", () => {
  const sources = withEnv(DRIVE_ENV, () =>
    resolveGoogleDriveSources("/envelopes/new"),
  );

  assert.ok(sources);
  assert.ok(sources.script.includes("https://apis.google.com"));
  assert.ok(sources.script.includes("https://accounts.google.com/gsi/client"));
  assert.ok(sources.frame.includes("https://docs.google.com"));
  assert.ok(sources.connect.includes("https://accounts.google.com/gsi/"));
  assert.ok(sources.style.includes("https://accounts.google.com/gsi/style"));
});
