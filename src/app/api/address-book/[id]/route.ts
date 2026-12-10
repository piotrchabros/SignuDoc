import { NextResponse } from "next/server";

import {
  AddressBookError,
  deleteContact,
  updateContact,
} from "@/lib/address-book";
import { requireVerifiedSenderSession } from "@/lib/auth/route-session";
import { logRouteError } from "@/lib/security/logging";
import {
  applyRateLimit,
  buildRateLimitKey,
} from "@/lib/security/route-controls";
import { getClientIpAddress, getRequestPathname } from "@/lib/security/request";
import { readLimitedBody } from "@/lib/utils/limited-body";

// One of the signed-in sender's own contacts. A teammate's contact, which
// they can see but not change, is "not found" here, the same as one that
// does not exist.

type AddressBookContactRouteContext = {
  params: Promise<{
    id: string;
  }>;
};

const noStore = { "cache-control": "private, no-store" };

/** A name, an email address, a company and a phone number: nothing more. */
const MAX_BODY_BYTES = 16 * 1024;

// Changes a contact: { name, email, kind?, organizationName?,
// organizationRole?, phone? }, where company still works for
// organizationName.
export async function PATCH(
  request: Request,
  context: AddressBookContactRouteContext,
) {
  const { id } = await context.params;

  return handleContactChange(
    request,
    "address_book_update_failure",
    async (userId) => {
      const body = await readJsonBody(request);

      if (body === null) {
        return NextResponse.json(
          { error: "Send the contact as a JSON object of up to 16 KB." },
          { headers: noStore, status: 400 },
        );
      }

      return NextResponse.json(
        { contact: await updateContact(userId, id, body) },
        { headers: noStore },
      );
    },
  );
}

// Deletes a contact.
export async function DELETE(
  request: Request,
  context: AddressBookContactRouteContext,
) {
  const { id } = await context.params;

  return handleContactChange(
    request,
    "address_book_delete_failure",
    async (userId) => {
      await deleteContact(userId, id);

      return NextResponse.json({ ok: true }, { headers: noStore });
    },
  );
}

/**
 * Runs one change to the sender's contacts once the session and the rate
 * limit let the request through, and turns an AddressBookError into its
 * answer.
 */
async function handleContactChange(
  request: Request,
  category: string,
  change: (userId: string) => Promise<Response>,
) {
  const sessionResult = await requireVerifiedSenderSession(request);

  if (sessionResult instanceof Response) {
    return sessionResult;
  }

  const rateLimitResponse = await applyRateLimit({
    category: "address_book_change",
    key: buildRateLimitKey(["address-book-change", sessionResult.user.id]),
    limit: 120,
    request,
    userId: sessionResult.user.id,
    windowMs: 10 * 60 * 1000,
  });

  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  try {
    return await change(sessionResult.user.id);
  } catch (error) {
    if (error instanceof AddressBookError) {
      return NextResponse.json(
        error.existing
          ? { contact: error.existing, error: error.message }
          : { error: error.message },
        { headers: noStore, status: error.statusCode },
      );
    }

    logRouteError(error, {
      category,
      ipAddress: getClientIpAddress(request.headers),
      message: "Unexpected failure while changing a contact.",
      path: getRequestPathname(request),
      userId: sessionResult.user.id,
    });

    return NextResponse.json(
      { error: "That change could not be saved." },
      { headers: noStore, status: 500 },
    );
  }
}

/** The JSON object in the body, or null when it is too large or not one. */
async function readJsonBody(request: Request): Promise<object | null> {
  const body = await readLimitedBody(request, MAX_BODY_BYTES).catch(() => null);

  if (!body) {
    return null;
  }

  try {
    const parsed = JSON.parse(new TextDecoder().decode(body)) as unknown;

    return typeof parsed === "object" && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}
