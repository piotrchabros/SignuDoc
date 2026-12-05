import { randomUUID } from "node:crypto";

import { type DbExecutor, getDb, queryMany } from "./db/connection.ts";
import { buildPendingUploadPrefix } from "./services/storage-keys.ts";
import {
  createStorageService,
  type StorageService,
} from "./services/storage.ts";

// Files the app stores in a user's pending folder itself (an upload through
// the app, a Google Drive import), as opposed to the ones a browser puts in
// Blob directly. Blob deletes its own after a day; local disk deletes
// nothing, so each of these is noted here and the daily cleanup deletes
// those still around after a day. Making a draft from one forgets it (see
// discardPendingUpload).

/** How long a staged file is kept for a draft to be made from it. */
export const STAGED_UPLOAD_TTL_SECONDS = 24 * 60 * 60;

/** How many expired staged files one cleanup deletes, at most. */
const EXPIRED_STAGED_UPLOADS_PER_SWEEP = 500;

function getCurrentUnixTimestamp() {
  return Math.floor(Date.now() / 1000);
}

/**
 * Stores a PDF the app has already checked in the user's pending folder,
 * and notes it for the cleanup. Returns the key to make a draft from.
 */
export async function stagePdfUpload(
  input: { body: Uint8Array; userId: string },
  {
    database = getDb(),
    now = getCurrentUnixTimestamp(),
    storageService = createStorageService(),
  }: {
    database?: DbExecutor;
    now?: number;
    storageService?: StorageService;
  } = {},
): Promise<{ uploadKey: string }> {
  const uploadKey = `${buildPendingUploadPrefix(input.userId)}${randomUUID()}.pdf`;

  await storageService.putObject({
    body: input.body,
    contentType: "application/pdf",
    key: uploadKey,
  });

  try {
    await database.query(
      `
        INSERT INTO staged_uploads (storage_key, user_id, created_at)
        VALUES ($1, $2, $3)
      `,
      [uploadKey, input.userId, now],
    );
  } catch (error) {
    // Nothing would ever delete a file the cleanup does not know about.
    await storageService.deleteObject(uploadKey).catch(() => undefined);

    throw error;
  }

  return { uploadKey };
}

/** Takes a staged file off the cleanup's list, once it has been dealt with. */
export async function forgetStagedUpload(
  key: string,
  database: DbExecutor = getDb(),
): Promise<void> {
  await database.query(`DELETE FROM staged_uploads WHERE storage_key = $1`, [
    key,
  ]);
}

/**
 * Deletes the staged files noted at or before `createdBefore`, oldest
 * first. A file that cannot be deleted now stays noted for the next
 * cleanup. Returns how many went.
 */
export async function deleteExpiredStagedUploads(
  createdBefore: number,
  database: DbExecutor,
  storageService: StorageService,
  limit = EXPIRED_STAGED_UPLOADS_PER_SWEEP,
): Promise<number> {
  const expired = await queryMany<{ storageKey: string }>(
    database,
    `
      SELECT storage_key AS "storageKey"
      FROM staged_uploads
      WHERE created_at <= $1
      ORDER BY created_at ASC, storage_key ASC
      LIMIT $2
    `,
    [createdBefore, limit],
  );
  let deleted = 0;

  for (const { storageKey } of expired) {
    try {
      // Deleting a file that is already gone succeeds.
      await storageService.deleteObject(storageKey);
      await forgetStagedUpload(storageKey, database);
      deleted += 1;
    } catch (error) {
      console.error(
        `Failed to delete staged upload ${storageKey}; it is tried again at the next cleanup:`,
        error,
      );
    }
  }

  return deleted;
}
