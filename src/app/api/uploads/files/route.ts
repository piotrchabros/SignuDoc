import { NextResponse } from "next/server";

import { requireVerifiedSenderSession } from "@/lib/auth/route-session";
import type { StagedSourceFile } from "@/lib/schemas/upload";
import { logRouteError } from "@/lib/security/logging";
import {
  applyRateLimit,
  buildRateLimitKey,
} from "@/lib/security/route-controls";
import { getClientIpAddress, getRequestPathname } from "@/lib/security/request";
import { DocumentImportError } from "@/lib/services/document-import";
import { preparePdfSource } from "@/lib/services/source-document";
import { stagePdfUpload } from "@/lib/staged-uploads";
import { MAX_REQUEST_BODY_BYTES } from "@/lib/types/domain";

// Converting a Word document can take a while.
export const maxDuration = 120;

// Takes one file the sender adds to an envelope on an install that stores
// files itself (no direct uploads to Blob). A Word document is converted to
// PDF here, the PDF is checked and kept in the sender's pending folder, and
// the key comes back for making the draft from it.
export async function POST(request: Request) {
  const sessionResult = await requireVerifiedSenderSession(request);

  if (sessionResult instanceof Response) {
    return sessionResult;
  }

  const session = sessionResult;
  const rateLimitResponse = await applyRateLimit({
    category: "source_upload_stage",
    key: buildRateLimitKey(["source-upload", session.user.id]),
    limit: 60,
    request,
    userId: session.user.id,
    windowMs: 10 * 60 * 1000,
  });

  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  // A body over the limit is cut short before it gets here, so it could
  // only fail to parse. Say why instead.
  const declaredLength = Number(request.headers.get("content-length"));

  if (declaredLength > MAX_REQUEST_BODY_BYTES) {
    return NextResponse.json(
      { error: "This file exceeds the 20 MB limit." },
      { status: 413 },
    );
  }

  const formData = await request.formData().catch(() => null);
  const uploadedFile = formData?.get("file");

  if (!formData) {
    return NextResponse.json(
      {
        error: "The upload could not be read. Choose the file again and retry.",
      },
      { status: 400 },
    );
  }

  if (!(uploadedFile instanceof File)) {
    return NextResponse.json({ error: "A file is required." }, { status: 400 });
  }

  try {
    const prepared = await preparePdfSource({
      body: new Uint8Array(await uploadedFile.arrayBuffer()),
      contentType: uploadedFile.type,
      filename: uploadedFile.name,
    });
    const { uploadKey } = await stagePdfUpload({
      body: prepared.body,
      userId: session.user.id,
    });
    const stagedFile: StagedSourceFile = {
      filename: prepared.originalFilename,
      format: prepared.format,
      origin: "device",
      pageCount: prepared.pageCount,
      sizeBytes: prepared.sizeBytes,
      uploadKey,
    };

    return NextResponse.json(stagedFile, { status: 201 });
  } catch (error) {
    if (error instanceof DocumentImportError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.code === "too_large" ? 413 : 400 },
      );
    }

    logRouteError(error, {
      category: "source_upload_stage_failure",
      ipAddress: getClientIpAddress(request.headers),
      message: "Unexpected failure while staging an uploaded file.",
      path: getRequestPathname(request),
      userId: session.user.id,
    });

    return NextResponse.json(
      { error: "Unable to upload the file." },
      { status: 500 },
    );
  }
}
