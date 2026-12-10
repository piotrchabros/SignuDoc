import { NextResponse } from "next/server";

import {
  AddressBookError,
  createContact,
  listVisibleContacts,
  suggestContacts,
} from "@/lib/address-book";
import { requireVerifiedSenderSession } from "@/lib/auth/route-session";
import { logRouteError } from "@/lib/security/logging";
import {
  applyRateLimit,
  buildRateLimitKey,
} from "@/lib/security/route-controls";
import { getClientIpAddress, getRequestPathname } from "@/lib/security/request";
import { readLimitedBody } from "@/lib/utils/limited-body";

// The signed-in sender's contacts ("Contacts" in the app): their own and
// their teammates'. See src/lib/address-book.ts.

const noStore = { "cache-control": "private, no-store" };

/** A name, an email address, a company and a phone number: nothing more. */
const MAX_BODY_BYTES = 16 * 1024;

// Lists the contacts the sender may see: ?q= narrows them, ?scope=mine
// keeps only their own, ?limit= caps the list. With ?suggest=1 it answers
// with suggestions for a signer being typed instead: one for each email
// address, the sender's own first.
export async function GET(request: Request) {
  const sessionResult = await requireVerifiedSenderSession(request);

  if (sessionResult instanceof Response) {
    return sessionResult;
  }

  const url = new URL(request.url);
  const query = url.searchParams.get("q")?.trim() ?? "";
  const limitParameter = url.searchParams.get("limit");
  const limit = limitParameter ? Number(limitParameter) : undefined;

  try {
    const contacts =
      url.searchParams.get("suggest") === "1"
        ? query
          ? await suggestContacts(sessionResult.user.id, query, limit)
          : []
        : await listVisibleContacts(sessionResult.user.id, {
            limit,
            query: query || undefined,
            scope: url.searchParams.get("scope") === "mine" ? "mine" : "all",
          });

    return NextResponse.json({ contacts }, { headers: noStore });
  } catch (error) {
    logRouteError(error, {
      category: "address_book_list_failure",
      ipAddress: getClientIpAddress(request.headers),
      message: "Unexpected failure while listing contacts.",
      path: getRequestPathname(request),
      userId: sessionResult.user.id,
    });

    return NextResponse.json(
      { error: "Your contacts could not be loaded." },
      { headers: noStore, status: 500 },
    );
  }
}

// Saves a contact: { name, email, kind?, organizationName?,
// organizationRole?, phone? }, where company still works for
// organizationName. One with an email address the sender already saved is
// refused with a 409 that carries it.
export async function POST(request: Request) {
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

  const body = await readJsonBody(request);

  if (body === null) {
    return invalidBody();
  }

  try {
    const contact = await createContact(sessionResult.user.id, body);

    return NextResponse.json({ contact }, { headers: noStore, status: 201 });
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
      category: "address_book_create_failure",
      ipAddress: getClientIpAddress(request.headers),
      message: "Unexpected failure while saving a contact.",
      path: getRequestPathname(request),
      userId: sessionResult.user.id,
    });

    return NextResponse.json(
      { error: "That contact could not be saved." },
      { headers: noStore, status: 500 },
    );
  }
}

function invalidBody() {
  return NextResponse.json(
    { error: "Send the contact as a JSON object of up to 16 KB." },
    { headers: noStore, status: 400 },
  );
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
