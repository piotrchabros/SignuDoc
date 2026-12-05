import assert from "node:assert/strict";
import { test } from "node:test";

import {
  acceptedSourceFormats,
  googleDriveApiBaseUrl,
  googleTokenInfoUrl,
  readGoogleDriveClientConfig,
  readGotenbergConfig,
  readUploadCapabilities,
  wordConversionEnabled,
} from "./document-integrations.ts";

test("Gotenberg is off unless a URL is set", () => {
  assert.equal(readGotenbergConfig({}), null);
  assert.equal(readGotenbergConfig({ GOTENBERG_URL: "  " }), null);
  assert.equal(
    readGotenbergConfig({ GOTENBERG_URL: "replace-with-gotenberg-url" }),
    null,
  );
  assert.equal(wordConversionEnabled({}), false);
  assert.deepEqual(acceptedSourceFormats({}), ["pdf"]);
});

test("Gotenberg config reads credentials and timeout with defaults", () => {
  assert.deepEqual(readGotenbergConfig({ GOTENBERG_URL: "http://g:3000/" }), {
    password: null,
    timeoutMs: 60000,
    url: "http://g:3000",
    username: null,
  });
  assert.deepEqual(
    readGotenbergConfig({
      GOTENBERG_PASSWORD: "pw",
      GOTENBERG_TIMEOUT_MS: "5000",
      GOTENBERG_URL: "http://g:3000",
      GOTENBERG_USERNAME: "u",
    }),
    { password: "pw", timeoutMs: 5000, url: "http://g:3000", username: "u" },
  );
  assert.equal(
    readGotenbergConfig({
      GOTENBERG_TIMEOUT_MS: "nope",
      GOTENBERG_URL: "http://g",
    })?.timeoutMs,
    60000,
  );
  assert.equal(wordConversionEnabled({ GOTENBERG_URL: "http://g" }), true);
  assert.deepEqual(acceptedSourceFormats({ GOTENBERG_URL: "http://g" }), [
    "pdf",
    "docx",
    "doc",
    "odt",
    "rtf",
  ]);
});

test("Google Drive needs all three values", () => {
  const all = {
    GOOGLE_API_KEY: "key",
    GOOGLE_APP_ID: "app",
    GOOGLE_CLIENT_ID: "client",
  };

  assert.deepEqual(readGoogleDriveClientConfig(all), {
    apiKey: "key",
    appId: "app",
    clientId: "client",
  });
  assert.equal(
    readGoogleDriveClientConfig({ ...all, GOOGLE_APP_ID: "" }),
    null,
  );
  assert.equal(readGoogleDriveClientConfig({}), null);
});

test("Google endpoints default and can be overridden", () => {
  assert.equal(googleDriveApiBaseUrl({}), "https://www.googleapis.com");
  assert.equal(
    googleDriveApiBaseUrl({ GOOGLE_DRIVE_API_URL: "http://localhost:9/" }),
    "http://localhost:9",
  );
  assert.equal(
    googleTokenInfoUrl({}),
    "https://oauth2.googleapis.com/tokeninfo",
  );
  assert.equal(
    googleTokenInfoUrl({ GOOGLE_TOKENINFO_URL: "http://localhost:9/t" }),
    "http://localhost:9/t",
  );
});

test("upload capabilities bundle the limits and integrations", () => {
  assert.deepEqual(readUploadCapabilities("uploads/", {}), {
    acceptedFormats: ["pdf"],
    directUploadPrefix: "uploads/",
    googleDrive: null,
    maxFileBytes: 20 * 1024 * 1024,
    maxFiles: 10,
  });
});
