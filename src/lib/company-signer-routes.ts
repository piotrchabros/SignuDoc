import { NextResponse } from "next/server";

import { requireAdminSession } from "./auth/admin.ts";
import {
  type AdminActor,
  CompanySignerError,
  listCompanySigners,
} from "./company-signers.ts";
import { logRouteError } from "./security/logging.ts";
import {
  applyRateLimit,
  buildRateLimitKey,
} from "./security/route-controls.ts";
import {
  getClientIpAddress,
  getRequestPathname,
  getRequestUserAgent,
} from "./security/request.ts";
import { readLimitedBody } from "./utils/limited-body.ts";

// What the routes under /api/admin/company-signers share: an
// administrator's session, a rate limit on changes, and the answer, which is
// always the list of company signers as it now stands.

const noStore = { "cache-control": "private, no-store" };

export async function respondWithCompanySigners(status = 200) {
  return NextResponse.json(
    { companySigners: await listCompanySigners() },
    { headers: noStore, status },
  );
}

/**
 * Runs one change to the company signers for an administrator, and answers with the
 * list after it. `change` gets who is making it, for the audit trail, and
 * reads the request's JSON body only once the session and the rate limit
 * have let the request through.
 */
export async function handleCompanySignerChange(
  request: Request,
  category: string,
  change: (actor: AdminActor, body: () => Promise<unknown>) => Promise<unknown>,
) {
  const sessionResult = await requireAdminSession(request);

  if (sessionResult instanceof Response) {
    return sessionResult;
  }

  const rateLimitResponse = await applyRateLimit({
    category: "company_signer_change",
    key: buildRateLimitKey(["company-signer-change", sessionResult.user.id]),
    limit: 120,
    request,
    userId: sessionResult.user.id,
    windowMs: 10 * 60 * 1000,
  });

  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  try {
    await change(
      {
        email: sessionResult.user.email,
        ipAddress: getClientIpAddress(request.headers),
        userAgent: getRequestUserAgent(request.headers),
        userId: sessionResult.user.id,
      },
      () => readJsonBody(request),
    );

    return await respondWithCompanySigners();
  } catch (error) {
    if (error instanceof CompanySignerError) {
      return NextResponse.json(
        { error: error.message },
        { headers: noStore, status: error.statusCode },
      );
    }

    logRouteError(error, {
      category,
      ipAddress: getClientIpAddress(request.headers),
      message: "Unexpected failure while changing a company signer.",
      path: getRequestPathname(request),
      userId: sessionResult.user.id,
    });

    return NextResponse.json(
      { error: "That change could not be saved." },
      { headers: noStore, status: 500 },
    );
  }
}

/** A name, an email address and a job title: nothing needs more than this. */
const MAX_BODY_BYTES = 16 * 1024;

/** The JSON body, or null when it is too large or not JSON. */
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
