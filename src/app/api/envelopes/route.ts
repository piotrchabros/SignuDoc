import { NextResponse } from "next/server";

import { requireVerifiedSenderSession } from "@/lib/auth/route-session";
import {
  assembleSourcePdf,
  normalizeCreateRequest,
} from "@/lib/envelope-sources";
import {
  buildCreateEnvelopeResponse,
  createDraftEnvelope,
} from "@/lib/envelopes";
import { getDb } from "@/lib/db/connection";
import { logRouteError } from "@/lib/security/logging";
import {
  applyRateLimit,
  buildRateLimitKey,
} from "@/lib/security/route-controls";
import { getClientIpAddress, getRequestPathname } from "@/lib/security/request";
import {
  DocumentImportError,
  getPdfImportErrorMessage,
} from "@/lib/services/document-import";
import { GotenbergError } from "@/lib/services/gotenberg";
import { PendingUploadError } from "@/lib/services/pending-uploads";

// Converting Word documents and joining several files can take a while.
export const maxDuration = 120;

export async function POST(request: Request) {
  const sessionResult = await requireVerifiedSenderSession(request);

  if (sessionResult instanceof Response) {
    return sessionResult;
  }

  const session = sessionResult;
  const rateLimitResponse = await applyRateLimit({
    category: "draft_envelope_create",
    key: buildRateLimitKey(["draft-create", session.user.id]),
    limit: 20,
    request,
    userId: session.user.id,
    windowMs: 10 * 60 * 1000,
  });

  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  const database = getDb();
  const draftRequest = await normalizeCreateRequest(request, session.user.id, {
    database,
  });

  if (draftRequest instanceof Response) {
    return draftRequest;
  }

  try {
    const { body, filename, sourceFiles } = await assembleSourcePdf(
      draftRequest.sources,
      draftRequest.title,
    );
    const result = await createDraftEnvelope(
      session.user.id,
      {
        signatureCard: draftRequest.options.signatureCard,
        signerLanguage: draftRequest.options.signerLanguage,
        sourcePdf: { body, contentType: "application/pdf", filename },
        title: draftRequest.title,
      },
      {
        addDefaultCompanySigner: true,
        createdAuditMetadata: { sourceFiles },
        database,
      },
    );

    return NextResponse.json(buildCreateEnvelopeResponse(result), {
      status: 201,
    });
  } catch (error) {
    if (error instanceof DocumentImportError) {
      const tooLarge =
        error.code === "too_large" || error.code === "merged_too_large";

      return NextResponse.json(
        { error: error.message },
        { status: tooLarge ? 413 : 400 },
      );
    }

    if (error instanceof PendingUploadError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    if (error instanceof GotenbergError) {
      return NextResponse.json(
        { error: getPdfImportErrorMessage("conversion_failed") },
        { status: 400 },
      );
    }

    logRouteError(error, {
      category: "draft_envelope_create_failure",
      ipAddress: getClientIpAddress(request.headers),
      message: "Unexpected failure while creating a draft envelope.",
      path: getRequestPathname(request),
      userId: session.user.id,
    });

    return NextResponse.json(
      { error: "Unable to create the draft envelope." },
      { status: 500 },
    );
  } finally {
    await draftRequest.cleanUp();
  }
}
