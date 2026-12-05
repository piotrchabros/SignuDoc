import { NextResponse } from "next/server";

import { requireAdminSession } from "@/lib/auth/admin";
import {
  handleCompanySignerChange,
  respondWithCompanySigners,
} from "@/lib/company-signer-routes";
import { createCompanySigner } from "@/lib/company-signers";
import { logRouteError } from "@/lib/security/logging";
import { getClientIpAddress, getRequestPathname } from "@/lib/security/request";

// The install's company signers, for Settings. Administrators only.

export async function GET(request: Request) {
  const sessionResult = await requireAdminSession(request);

  if (sessionResult instanceof Response) {
    return sessionResult;
  }

  try {
    return await respondWithCompanySigners();
  } catch (error) {
    logRouteError(error, {
      category: "company_signer_list_failure",
      ipAddress: getClientIpAddress(request.headers),
      message: "Unexpected failure while listing company signers.",
      path: getRequestPathname(request),
      userId: sessionResult.user.id,
    });

    return NextResponse.json(
      { error: "The company signers could not be loaded." },
      { status: 500 },
    );
  }
}

// Adds a company signer: { name, email, jobTitle?, isDefault? }.
// Administrators only.
export async function POST(request: Request) {
  return handleCompanySignerChange(
    request,
    "company_signer_create_failure",
    async (actor, body) => createCompanySigner(actor, await body()),
  );
}
