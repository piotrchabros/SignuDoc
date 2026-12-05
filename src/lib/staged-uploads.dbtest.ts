import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import type pg from "pg";

import { openTestDatabase } from "./db/test-database.ts";
import { runRetentionSweep } from "./retention.ts";
import type { EmailService } from "./services/email.ts";
import { discardPendingUpload } from "./services/pending-uploads.ts";
import {
  createStorageService,
  type StorageService,
} from "./services/storage.ts";
import {
  isPendingUploadKey,
  pendingUploadFormat,
} from "./services/storage-keys.ts";
import {
  deleteExpiredStagedUploads,
  STAGED_UPLOAD_TTL_SECONDS,
  stagePdfUpload,
} from "./staged-uploads.ts";

// Files the app stages for a user before a draft is made from them, against
// a real Postgres: noted when stored, forgotten when used, and deleted by
// the daily cleanup when nobody used them. Run with `npm run test:db`.

const PDF = new Uint8Array([37, 80, 68, 70, 45]);

let database: pg.Pool;
let storageDir: string;
let storageService: StorageService;
const createdUsers: string[] = [];

before(async () => {
  database = await openTestDatabase();
  storageDir = await mkdtemp(path.join(tmpdir(), "signudoc-staged-"));
  Object.assign(process.env, {
    STORAGE_DRIVER: "local",
    STORAGE_LOCAL_DIR: storageDir,
  });
  storageService = createStorageService();
});

after(async () => {
  await database.query(`delete from public."user" where id = any($1)`, [
    createdUsers,
  ]);
  await database.end();
  await rm(storageDir, { force: true, recursive: true });
});

async function createUser() {
  const id = randomUUID();

  createdUsers.push(id);
  await database.query(
    `insert into public."user" (id, name, email, role) values ($1, 'Sam Sender', $2, 'user')`,
    [id, `${id}@example.test`],
  );

  return id;
}

async function stagedKeysOf(userId: string) {
  const result = await database.query<{ storage_key: string }>(
    `select storage_key from staged_uploads where user_id = $1 order by created_at`,
    [userId],
  );

  return result.rows.map((row) => row.storage_key);
}

async function fileExists(key: string) {
  return (await storageService.headObject(key)).exists;
}

function stageAt(userId: string, now: number) {
  return stagePdfUpload(
    { body: PDF, userId },
    { database, now, storageService },
  );
}

test("a staged PDF is stored in the user's pending folder and noted", async () => {
  const userId = await createUser();
  const { uploadKey } = await stageAt(userId, 1_000);

  assert.ok(isPendingUploadKey(uploadKey, userId));
  assert.equal(pendingUploadFormat(uploadKey), "pdf");
  assert.deepEqual(
    [...(await storageService.getObject(uploadKey)).body],
    [...PDF],
  );
  assert.deepEqual(await stagedKeysOf(userId), [uploadKey]);
});

test("a staged file that is used is deleted and forgotten", async () => {
  const userId = await createUser();
  const { uploadKey } = await stageAt(userId, 1_000);

  await discardPendingUpload({ database, key: uploadKey, storageService });

  assert.equal(await fileExists(uploadKey), false);
  assert.deepEqual(await stagedKeysOf(userId), []);
});

test("a staged file that could not be noted is not kept", async () => {
  // No such account: the note is refused.
  const userId = `missing-${randomUUID()}`;
  const stored: string[] = [];
  const watching: StorageService = {
    ...storageService,
    putObject: async (input) => {
      stored.push(input.key);

      return storageService.putObject(input);
    },
  };

  await assert.rejects(
    stagePdfUpload(
      { body: PDF, userId },
      { database, storageService: watching },
    ),
  );
  assert.equal(stored.length, 1);
  assert.equal(await fileExists(stored[0]!), false);
});

test("the cleanup deletes staged files older than a day, and only those", async () => {
  const userId = await createUser();
  const now = 10_000_000;
  const old = await stageAt(userId, now - STAGED_UPLOAD_TTL_SECONDS - 1);
  const fresh = await stageAt(userId, now - 60);

  assert.ok(
    (await deleteExpiredStagedUploads(
      now - STAGED_UPLOAD_TTL_SECONDS,
      database,
      storageService,
    )) >= 1,
  );

  assert.equal(await fileExists(old.uploadKey), false);
  assert.equal(await fileExists(fresh.uploadKey), true);
  assert.deepEqual(await stagedKeysOf(userId), [fresh.uploadKey]);
});

test("a staged file that cannot be deleted stays noted for the next cleanup", async () => {
  const userId = await createUser();
  const { uploadKey } = await stageAt(userId, 1_000);
  const refusing: StorageService = {
    ...storageService,
    deleteObject: async (key) => {
      if (key === uploadKey) {
        throw new Error("Storage refuses this one.");
      }

      return storageService.deleteObject(key);
    },
  };
  const originalConsoleError = console.error;

  console.error = () => {};

  try {
    await deleteExpiredStagedUploads(2_000, database, refusing);
  } finally {
    console.error = originalConsoleError;
  }

  assert.equal(await fileExists(uploadKey), true);
  assert.deepEqual(await stagedKeysOf(userId), [uploadKey]);

  await deleteExpiredStagedUploads(2_000, database, storageService);
  assert.deepEqual(await stagedKeysOf(userId), []);
});

test("the daily cleanup deletes the staged files nobody used", async () => {
  const userId = await createUser();
  const now = Math.floor(Date.now() / 1000);
  const old = await stageAt(userId, now - STAGED_UPLOAD_TTL_SECONDS - 1);
  const fresh = await stageAt(userId, now);
  const emailService: EmailService = {
    async send(message) {
      return { accepted: [message.to], rejected: [] };
    },
    async sendBatch(messages) {
      return Promise.all(messages.map((message) => this.send(message)));
    },
  };

  const summary = await runRetentionSweep({
    database,
    emailService,
    now,
    storageService,
  });

  assert.ok(summary.stagedUploadsDeleted >= 1);
  assert.equal(await fileExists(old.uploadKey), false);
  assert.deepEqual(await stagedKeysOf(userId), [fresh.uploadKey]);
});

test("deleting an account takes its notes with it", async () => {
  const userId = await createUser();

  await stageAt(userId, 1_000);
  await database.query(`delete from public."user" where id = $1`, [userId]);

  assert.deepEqual(await stagedKeysOf(userId), []);
});
