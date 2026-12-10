import { randomUUID } from "node:crypto";
import { z } from "zod";

import {
  type DbExecutor,
  getDb,
  queryMany,
  queryOne,
} from "./db/connection.ts";
import { sharesTeamCondition } from "./envelope-access.ts";
import { emailSchema, nameSchema } from "./schemas/common.ts";
import { missingOrganizationNameMessage } from "./schemas/signer.ts";
import { type SignerKind, signerKinds } from "./types/domain.ts";

// Address book ("Contacts" in the app): people a user saves to pick as
// signers later. A contact belongs to the user who saved it, and only they
// change or delete it. People who share a team with them can see it, in the
// list and as a suggestion while typing a signer; an administrator gets no
// more than that. Someone else's contact that the user may not see is
// reported as "not found", the same as one that does not exist.

export const DEFAULT_CONTACT_LIST_LIMIT = 50;
export const MAX_CONTACT_LIST_LIMIT = 200;
export const DEFAULT_CONTACT_SUGGESTION_LIMIT = 8;
const MAX_CONTACT_SUGGESTION_LIMIT = 50;

export type AddressBookContact = {
  company: string | null;
  /** True only for the viewer's own contacts. */
  editable: boolean;
  email: string;
  id: string;
  /** A private person, or someone who represents an organization. */
  kind: SignerKind;
  name: string;
  organizationName: string | null;
  organizationRole: string | null;
  ownerName: string | null;
  ownerUserId: string;
  phone: string | null;
  updatedAt: number;
};

export class AddressBookError extends Error {
  readonly statusCode: number;
  /** On a 409: the contact the user already has with that email address. */
  readonly existing?: AddressBookContact;

  constructor(
    message: string,
    statusCode: number,
    existing?: AddressBookContact,
  ) {
    super(message);
    this.name = "AddressBookError";
    this.statusCode = statusCode;
    this.existing = existing;
  }
}

/** Trims a string, and turns a blank or missing value into null. */
function blankToNull(value: unknown): unknown {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value !== "string") {
    return value;
  }

  const trimmedValue = value.trim();

  return trimmedValue.length > 0 ? trimmedValue : null;
}

export const addressBookContactInputSchema = z
  .object({
    // The old name for organizationName, still accepted. Both columns are
    // written, so a rollback keeps working.
    company: z.preprocess(
      blankToNull,
      z
        .string()
        .max(160, "Keep the organization to 160 characters.")
        .nullable(),
    ),
    email: emailSchema,
    kind: z.enum(signerKinds).default("person"),
    name: nameSchema,
    organizationName: z.preprocess(
      blankToNull,
      z
        .string()
        .max(160, "Keep the organization to 160 characters.")
        .nullable(),
    ),
    organizationRole: z.preprocess(
      blankToNull,
      z.string().max(120, "Keep the role to 120 characters.").nullable(),
    ),
    phone: z.preprocess(
      blankToNull,
      z
        .string()
        .regex(
          /^[+0-9 ()./-]{3,40}$/,
          "Enter a phone number of 3 to 40 digits, spaces and + ( ) . / -.",
        )
        .nullable(),
    ),
  })
  .superRefine((contact, ctx) => {
    if (
      contact.kind === "representative" &&
      !(contact.organizationName ?? contact.company)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: missingOrganizationNameMessage,
        path: ["organizationName"],
      });
    }
  })
  .transform((contact) => {
    const organizationName = contact.organizationName ?? contact.company;

    return {
      ...contact,
      company: organizationName,
      organizationName,
    };
  });

export type AddressBookContactInput = z.infer<
  typeof addressBookContactInputSchema
>;

function parseInput(input: unknown): AddressBookContactInput {
  const parsed = addressBookContactInputSchema.safeParse(input);

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path[0];

    throw new AddressBookError(
      field === "email"
        ? "Enter a valid email address."
        : field === "name"
          ? "Enter a name of up to 120 characters."
          : (issue?.message ?? "Check what you entered."),
      400,
    );
  }

  return parsed.data;
}

function escapeLike(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll("%", "\\%")
    .replaceAll("_", "\\_");
}

function clampLimit(limit: number | undefined, fallback: number, max: number) {
  if (limit === undefined || !Number.isFinite(limit)) {
    return fallback;
  }

  return Math.min(Math.max(Math.trunc(limit), 1), max);
}

/** The columns of an AddressBookContact, for the viewer in `viewer`. */
function contactColumns(viewer: string): string {
  return `
    c.id,
    c.name,
    c.email,
    c.company,
    c.kind,
    c.organization_name AS "organizationName",
    c.organization_role AS "organizationRole",
    c.phone,
    c.user_id AS "ownerUserId",
    owner.name AS "ownerName",
    c.user_id = ${viewer} AS editable,
    c.updated_at AS "updatedAt"
  `;
}

/** SQL that is true when the viewer in `viewer` may see the contact `c`. */
function visibleCondition(viewer: string): string {
  return `(c.user_id = ${viewer} OR ${sharesTeamCondition(viewer, "c")})`;
}

/** SQL that is true when the contact `c` matches the search in `search`. */
function searchCondition(search: string): string {
  return `(
    c.name ILIKE ${search} ESCAPE '\\'
    OR c.email ILIKE ${search} ESCAPE '\\'
    OR c.company ILIKE ${search} ESCAPE '\\'
    OR c.organization_name ILIKE ${search} ESCAPE '\\'
  )`;
}

async function getOwnContact(
  userId: string,
  contactId: string,
  database: DbExecutor,
): Promise<AddressBookContact | null> {
  return queryOne<AddressBookContact>(
    database,
    `
      SELECT ${contactColumns("$1")}
      FROM address_book_contacts c
      LEFT JOIN public."user" owner ON owner.id = c.user_id
      WHERE c.user_id = $1 AND c.id = $2
    `,
    [userId, contactId],
  );
}

async function getOwnContactByEmail(
  userId: string,
  email: string,
  database: DbExecutor,
): Promise<AddressBookContact | null> {
  return queryOne<AddressBookContact>(
    database,
    `
      SELECT ${contactColumns("$1")}
      FROM address_book_contacts c
      LEFT JOIN public."user" owner ON owner.id = c.user_id
      WHERE c.user_id = $1 AND lower(c.email) = lower($2)
    `,
    [userId, email],
  );
}

async function duplicateEmailError(
  userId: string,
  email: string,
  database: DbExecutor,
): Promise<AddressBookError> {
  const existing = await getOwnContactByEmail(userId, email, database);

  return new AddressBookError(
    "You already have a contact with that email address.",
    409,
    existing ?? undefined,
  );
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

/**
 * The contacts the viewer may see, by name: their own and, unless `scope`
 * is "mine", their teammates'. `query` narrows them by name, email address
 * organization.
 */
export async function listVisibleContacts(
  viewerUserId: string,
  options: { limit?: number; query?: string; scope?: "all" | "mine" } = {},
  database: DbExecutor = getDb(),
): Promise<AddressBookContact[]> {
  const values: unknown[] = [viewerUserId];
  const conditions = [
    options.scope === "mine" ? "c.user_id = $1" : visibleCondition("$1"),
  ];
  const query = options.query?.trim();

  if (query) {
    values.push(`%${escapeLike(query)}%`);
    conditions.push(searchCondition(`$${values.length}`));
  }

  values.push(
    clampLimit(
      options.limit,
      DEFAULT_CONTACT_LIST_LIMIT,
      MAX_CONTACT_LIST_LIMIT,
    ),
  );

  return queryMany<AddressBookContact>(
    database,
    `
      SELECT ${contactColumns("$1")}
      FROM address_book_contacts c
      LEFT JOIN public."user" owner ON owner.id = c.user_id
      WHERE ${conditions.join(" AND ")}
      ORDER BY lower(c.name), lower(c.email), c.id
      LIMIT $${values.length}
    `,
    values,
  );
}

/**
 * Contacts to suggest while the viewer types a signer: one for each email
 * address, the viewer's own before a teammate's, and the viewer's own
 * first in the list.
 */
export async function suggestContacts(
  viewerUserId: string,
  query: string,
  limit: number = DEFAULT_CONTACT_SUGGESTION_LIMIT,
  database: DbExecutor = getDb(),
): Promise<AddressBookContact[]> {
  const search = `%${escapeLike(query.trim())}%`;

  return queryMany<AddressBookContact>(
    database,
    `
      SELECT *
      FROM (
        SELECT DISTINCT ON (lower(c.email)) ${contactColumns("$1")}
        FROM address_book_contacts c
        LEFT JOIN public."user" owner ON owner.id = c.user_id
        WHERE ${visibleCondition("$1")} AND ${searchCondition("$2")}
        ORDER BY lower(c.email), c.user_id = $1 DESC, c.updated_at DESC, c.id
      ) suggestions
      ORDER BY editable DESC, lower(name), lower(email), id
      LIMIT $3
    `,
    [
      viewerUserId,
      search,
      clampLimit(
        limit,
        DEFAULT_CONTACT_SUGGESTION_LIMIT,
        MAX_CONTACT_SUGGESTION_LIMIT,
      ),
    ],
  );
}

/**
 * Saves a contact for the user. One with an email address they already
 * saved, whatever its case, is refused with a 409 that carries it.
 */
export async function createContact(
  userId: string,
  input: unknown,
  database: DbExecutor = getDb(),
): Promise<AddressBookContact> {
  const parsed = parseInput(input);
  const now = Math.floor(Date.now() / 1000);
  const id = randomUUID();
  const inserted = await database.query(
    `
      INSERT INTO address_book_contacts (
        id, user_id, name, email, company, phone, kind, organization_name,
        organization_role, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)
      ON CONFLICT (user_id, lower(email)) DO NOTHING
    `,
    [
      id,
      userId,
      parsed.name,
      parsed.email,
      parsed.company,
      parsed.phone,
      parsed.kind,
      parsed.organizationName,
      parsed.organizationRole,
      now,
    ],
  );

  if (inserted.rowCount !== 1) {
    throw await duplicateEmailError(userId, parsed.email, database);
  }

  const contact = await getOwnContact(userId, id, database);

  if (!contact) {
    throw new AddressBookError("That contact no longer exists.", 404);
  }

  return contact;
}

/** Changes one of the user's own contacts. Anyone else's is "not found". */
export async function updateContact(
  userId: string,
  contactId: string,
  input: unknown,
  database: DbExecutor = getDb(),
): Promise<AddressBookContact> {
  const parsed = parseInput(input);
  const now = Math.floor(Date.now() / 1000);
  let updated;

  try {
    updated = await database.query(
      `
        UPDATE address_book_contacts
        SET name = $3, email = $4, company = $5, phone = $6, kind = $7,
          organization_name = $8, organization_role = $9, updated_at = $10
        WHERE user_id = $1 AND id = $2
      `,
      [
        userId,
        contactId,
        parsed.name,
        parsed.email,
        parsed.company,
        parsed.phone,
        parsed.kind,
        parsed.organizationName,
        parsed.organizationRole,
        now,
      ],
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw await duplicateEmailError(userId, parsed.email, database);
    }

    throw error;
  }

  const contact =
    updated.rowCount === 1
      ? await getOwnContact(userId, contactId, database)
      : null;

  if (!contact) {
    throw new AddressBookError("That contact no longer exists.", 404);
  }

  return contact;
}

/** Deletes one of the user's own contacts. Anyone else's is "not found". */
export async function deleteContact(
  userId: string,
  contactId: string,
  database: DbExecutor = getDb(),
): Promise<void> {
  const deleted = await database.query(
    `DELETE FROM address_book_contacts WHERE user_id = $1 AND id = $2`,
    [userId, contactId],
  );

  if (deleted.rowCount !== 1) {
    throw new AddressBookError("That contact no longer exists.", 404);
  }
}
