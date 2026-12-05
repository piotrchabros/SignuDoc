import { NextResponse } from "next/server";
import { z } from "zod";

import { requireVerifiedSenderSession } from "@/lib/auth/route-session";
import {
  readGoogleDriveClientConfig,
  wordConversionEnabled,
} from "@/lib/document-integrations";
import type { StagedSourceFile } from "@/lib/schemas/upload";
import { logRouteError } from "@/lib/security/logging";
import {
  applyRateLimit,
  buildRateLimitKey,
} from "@/lib/security/route-controls";
import { getClientIpAddress, getRequestPathname } from "@/lib/security/request";
import { DocumentImportError } from "@/lib/services/document-import";
import {
  downloadDriveFile,
  GoogleDriveImportError,
} from "@/lib/services/google-drive";
import { preparePdfSource } from "@/lib/services/source-document";
import { stagePdfUpload } from "@/lib/staged-uploads";
import { readLimitedBody } from "@/lib/utils/limited-body";

// Downloading from Drive and converting a Word document can take a while.
export const maxDuration = 120;

/** A file id and an access token: nothing more. */
const MAX_BODY_BYTES = 8 * 1024;

const driveImportRequestSchema = z.object({
  accessToken: z.string().min(1).max(4096),
  fileId: z.string().min(1).max(256),
});

// Imports one file the sender picked in Google Drive. The server downloads
// it with the browser's short-lived access token (see
// src/lib/services/google-drive.ts), converts it if it is a Word document,
// checks it and keeps it in the sender's pending folder like an upload. The
// token is never stored or logged.
export async function POST(request: Request) {
  const sessionResult = await requireVerifiedSenderSession(request);

  if (sessionResult instanceof Response) {
    return sessionResult;
  }

  const session = sessionResult;
  const rateLimitResponse = await applyRateLimit({
    category: "google_drive_import",
    key: buildRateLimitKey(["google-drive-import", session.user.id]),
    limit: 30,
    request,
    userId: session.user.id,
    windowMs: 10 * 60 * 1000,
  });

  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  const driveConfig = readGoogleDriveClientConfig();

  if (!driveConfig) {
    return NextResponse.json(
      { error: "Google Drive is not available on this install." },
      { status: 404 },
    );
  }

  const parsedRequest = driveImportRequestSchema.safeParse(
    await readJsonBody(request),
  );

  if (!parsedRequest.success) {
    return NextResponse.json(
      { error: "Invalid Google Drive request." },
      { status: 400 },
    );
  }

  try {
    const download = await downloadDriveFile({
      accessToken: parsedRequest.data.accessToken,
      allowWord: wordConversionEnabled(),
      clientId: driveConfig.clientId,
      fileId: parsedRequest.data.fileId,
    });
    const prepared = await preparePdfSource({
      body: download.body,
      contentType: download.contentType,
      filename: download.filename,
    });
    const { uploadKey } = await stagePdfUpload({
      body: prepared.body,
      userId: session.user.id,
    });
    const stagedFile: StagedSourceFile = {
      filename: download.filename,
      format: prepared.format,
      origin: "google-drive",
      pageCount: prepared.pageCount,
      sizeBytes: prepared.sizeBytes,
      uploadKey,
    };

    return NextResponse.json(stagedFile, { status: 201 });
  } catch (error) {
    if (error instanceof GoogleDriveImportError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.statusCode },
      );
    }

    if (error instanceof DocumentImportError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.code === "too_large" ? 413 : 400 },
      );
    }

    // Only the error and where it happened: never the request body, which
    // holds the access token.
    logRouteError(error, {
      category: "google_drive_import_failure",
      ipAddress: getClientIpAddress(request.headers),
      message: "Unexpected failure while importing a Google Drive file.",
      path: getRequestPathname(request),
      userId: session.user.id,
    });

    return NextResponse.json(
      { error: "Unable to import the file from Google Drive." },
      { status: 500 },
    );
  }
}

/** The JSON in the body, or null when it is too large or not JSON. */
async function readJsonBody(request: Request): Promise<unknown> {
  const body = await readLimitedBody(request, MAX_BODY_BYTES).catch(() => null);

  if (!body) {
    return null;
  }

  try {
    return JSON.parse(new TextDecoder().decode(body)) as unknown;
  } catch {
    return null;
  }
}
