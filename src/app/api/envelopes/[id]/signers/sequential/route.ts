import { NextResponse } from "next/server";

import { requireVerifiedSenderSession } from "@/lib/auth/route-session";
import { getDb } from "@/lib/db/connection";
import {
  EnvelopeMutationError,
  makeDraftSigningOrderSequential,
} from "@/lib/envelopes";
import { logRouteError } from "@/lib/security/logging";
import { getClientIpAddress, getRequestPathname } from "@/lib/security/request";

type EnvelopeSequentialSignersRouteContext = {
  params: Promise<{
    id: string;
  }>;
};

// Gives each signer of a draft their own step, in list order, as signatures
// through a signing provider need.

export async function POST(
  request: Request,
  context: EnvelopeSequentialSignersRouteContext,
) {
  const sessionResult = await requireVerifiedSenderSession(request);

  if (sessionResult instanceof Response) {
    return sessionResult;
  }

  const session = sessionResult;
  const { id } = await context.params;

  try {
    await makeDraftSigningOrderSequential(session.user.id, id, getDb());

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (error) {
    if (error instanceof EnvelopeMutationError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.statusCode },
      );
    }

    logRouteError(error, {
      category: "draft_envelope_signers_failure",
      ipAddress: getClientIpAddress(request.headers),
      message: "Unexpected failure while setting the signing order.",
      path: getRequestPathname(request),
      userId: session.user.id,
    });

    return NextResponse.json(
      { error: "Unable to change this draft's signing order." },
      { status: 500 },
    );
  }
}
