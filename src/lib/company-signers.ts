import { randomUUID } from "node:crypto";
import { z } from "zod";

import {
  type DbExecutor,
  type DbPool,
  getDb,
  queryMany,
  queryOne,
  withTransaction,
} from "./db/connection.ts";
import { emailSchema } from "./schemas/common.ts";
import { recordSystemAuditEvent } from "./services/system-audit.ts";
import type { TeamActor } from "./teams.ts";

// Company signers: people on the company's side who countersign. They are
// install-wide, and only an administrator adds, changes or deletes one, each
// change recorded in the install's audit trail in the same transaction. At
// most one is the default, which the web upload flow adds as the last signer
// of a new draft. A company signer is added to an envelope as a representative
// of the organization named in settings, with its jobTitle as the role; when
// no organization name is set, it is added as a private person.

export const MAX_COMPANY_SIGNER_NAME_LENGTH = 120;
export const MAX_COMPANY_SIGNER_JOB_TITLE_LENGTH = 120;

export type CompanySigner = {
  email: string;
  id: string;
  isDefault: boolean;
  jobTitle: string | null;
  name: string;
};

export type CompanySignerOption = Omit<CompanySigner, "isDefault">;

export type AdminActor = TeamActor;

export class CompanySignerError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = "CompanySignerError";
    this.statusCode = statusCode;
  }
}

const companySignerNameSchema = z
  .string()
  .trim()
  .min(1, "Give the company signer a name.")
  .max(MAX_COMPANY_SIGNER_NAME_LENGTH, "Keep the name to 120 characters.");

/** A job title, where an empty one means none. */
const jobTitleSchema = z
  .string()
  .trim()
  .max(
    MAX_COMPANY_SIGNER_JOB_TITLE_LENGTH,
    "Keep the job title to 120 characters.",
  )
  .nullable()
  .transform((value) => (value ? value : null));

export const companySignerInputSchema = z.object({
  email: emailSchema,
  isDefault: z.boolean().optional(),
  jobTitle: jobTitleSchema.optional(),
  name: companySignerNameSchema,
});

export const updateCompanySignerSchema = companySignerInputSchema.partial();

function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);

  if (!parsed.success) {
    throw new CompanySignerError(
      parsed.error.issues[0]?.message ?? "Check what you entered.",
      400,
    );
  }

  return parsed.data;
}

/** The unique index a write ran into, if it ran into one. */
function uniqueViolation(error: unknown): string | null {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  ) {
    return "constraint" in error && typeof error.constraint === "string"
      ? error.constraint
      : "";
  }

  return null;
}

function toCompanySignerError(error: unknown): unknown {
  const constraint = uniqueViolation(error);

  if (constraint === null) {
    return error;
  }

  if (constraint === "company_signers_one_default") {
    return new CompanySignerError(
      "Another company signer was made the default at the same time. Try again.",
      409,
    );
  }

  return new CompanySignerError(
    "That address is already a company signer.",
    409,
  );
}

/**
 * Refuses anyone but an administrator, read with a share of their account
 * row so a change of role waits for this transaction, or this one for it.
 */
async function assertAdministrator(actor: AdminActor, tx: DbExecutor) {
  const account = await queryOne<{ role: string }>(
    tx,
    `SELECT role FROM public."user" WHERE id = $1 FOR SHARE`,
    [actor.userId],
  );

  if (account?.role !== "admin") {
    throw new CompanySignerError(
      "Only an administrator can change company signers.",
      403,
    );
  }
}

const COMPANY_SIGNER_COLUMNS = `
  id,
  name,
  email,
  job_title AS "jobTitle",
  is_default AS "isDefault"
`;

/** The company signer, held until the transaction ends. */
async function lockCompanySigner(id: string, tx: DbExecutor) {
  const companySigner = await queryOne<CompanySigner>(
    tx,
    `SELECT ${COMPANY_SIGNER_COLUMNS} FROM company_signers WHERE id = $1 FOR UPDATE`,
    [id],
  );

  if (!companySigner) {
    throw new CompanySignerError("That company signer no longer exists.", 404);
  }

  return companySigner;
}

/**
 * Takes the default away from whichever company signer has it, other than
 * `exceptId`, and says who that was.
 */
async function clearDefault(
  exceptId: string,
  now: number,
  tx: DbExecutor,
): Promise<CompanySigner | null> {
  return queryOne<CompanySigner>(
    tx,
    `
      UPDATE company_signers
      SET is_default = false, updated_at = $2
      WHERE is_default AND id <> $1
      RETURNING ${COMPANY_SIGNER_COLUMNS}
    `,
    [exceptId, now],
  );
}

function auditContext(actor: AdminActor) {
  return {
    actorEmail: actor.email,
    actorUserId: actor.userId,
    ipAddress: actor.ipAddress ?? null,
    userAgent: actor.userAgent ?? null,
  };
}

function auditMetadata(companySigner: CompanySigner) {
  return {
    companySignerId: companySigner.id,
    email: companySigner.email,
    isDefault: companySigner.isDefault,
    name: companySigner.name,
  };
}

/** Every company signer, the default first and then by name. */
export async function listCompanySigners(
  database: DbExecutor = getDb(),
): Promise<CompanySigner[]> {
  return queryMany<CompanySigner>(
    database,
    `
      SELECT ${COMPANY_SIGNER_COLUMNS}
      FROM company_signers
      ORDER BY is_default DESC, lower(name), lower(email), id
    `,
  );
}

/** The company signer the web upload flow adds to a new draft, if any. */
export async function getDefaultCompanySigner(
  database: DbExecutor = getDb(),
): Promise<CompanySigner | null> {
  return queryOne<CompanySigner>(
    database,
    `SELECT ${COMPANY_SIGNER_COLUMNS} FROM company_signers WHERE is_default`,
  );
}

export async function createCompanySigner(
  actor: AdminActor,
  input: unknown,
  database: DbPool = getDb(),
): Promise<void> {
  const parsed = parseInput(companySignerInputSchema, input);
  const now = Math.floor(Date.now() / 1000);
  const companySigner: CompanySigner = {
    email: parsed.email,
    id: randomUUID(),
    isDefault: parsed.isDefault ?? false,
    jobTitle: parsed.jobTitle ?? null,
    name: parsed.name,
  };

  try {
    await withTransaction(async (tx) => {
      await assertAdministrator(actor, tx);

      const replacedDefault = companySigner.isDefault
        ? await clearDefault(companySigner.id, now, tx)
        : null;

      await tx.query(
        `
          INSERT INTO company_signers
            (id, name, email, job_title, is_default, created_at, updated_at)
          VALUES ($1, $2, $3, $4, $5, $6, $6)
        `,
        [
          companySigner.id,
          companySigner.name,
          companySigner.email,
          companySigner.jobTitle,
          companySigner.isDefault,
          now,
        ],
      );
      await recordSystemAuditEvent(
        {
          ...auditContext(actor),
          createdAt: now,
          event: "company_signer_created",
          metadata: {
            ...auditMetadata(companySigner),
            ...(replacedDefault
              ? { replacedDefault: auditMetadata(replacedDefault) }
              : {}),
          },
        },
        tx,
      );
    }, database);
  } catch (error) {
    throw toCompanySignerError(error);
  }
}

/**
 * Changes what is given of a company signer. Making one the default takes
 * it away from the one that had it, in the same transaction.
 */
export async function updateCompanySigner(
  actor: AdminActor,
  id: string,
  input: unknown,
  database: DbPool = getDb(),
): Promise<void> {
  const parsed = parseInput(updateCompanySignerSchema, input);
  const now = Math.floor(Date.now() / 1000);

  try {
    await withTransaction(async (tx) => {
      await assertAdministrator(actor, tx);

      const current = await lockCompanySigner(id, tx);
      const next: CompanySigner = {
        email: parsed.email ?? current.email,
        id,
        isDefault: parsed.isDefault ?? current.isDefault,
        jobTitle:
          parsed.jobTitle === undefined ? current.jobTitle : parsed.jobTitle,
        name: parsed.name ?? current.name,
      };

      if (
        next.email === current.email &&
        next.isDefault === current.isDefault &&
        next.jobTitle === current.jobTitle &&
        next.name === current.name
      ) {
        return;
      }

      const replacedDefault =
        next.isDefault && !current.isDefault
          ? await clearDefault(id, now, tx)
          : null;

      await tx.query(
        `
          UPDATE company_signers
          SET name = $1, email = $2, job_title = $3, is_default = $4,
            updated_at = $5
          WHERE id = $6
        `,
        [next.name, next.email, next.jobTitle, next.isDefault, now, id],
      );
      await recordSystemAuditEvent(
        {
          ...auditContext(actor),
          createdAt: now,
          event: "company_signer_updated",
          metadata: {
            ...auditMetadata(next),
            from: {
              email: current.email,
              isDefault: current.isDefault,
              jobTitle: current.jobTitle,
              name: current.name,
            },
            ...(replacedDefault
              ? { replacedDefault: auditMetadata(replacedDefault) }
              : {}),
          },
        },
        tx,
      );
    }, database);
  } catch (error) {
    throw toCompanySignerError(error);
  }
}

/**
 * Deletes a company signer. Signers already added from it stay on their
 * envelopes as they are.
 */
export async function deleteCompanySigner(
  actor: AdminActor,
  id: string,
  database: DbPool = getDb(),
): Promise<void> {
  await withTransaction(async (tx) => {
    await assertAdministrator(actor, tx);

    const companySigner = await lockCompanySigner(id, tx);

    await tx.query(`DELETE FROM company_signers WHERE id = $1`, [id]);
    await recordSystemAuditEvent(
      {
        ...auditContext(actor),
        event: "company_signer_deleted",
        metadata: auditMetadata(companySigner),
      },
      tx,
    );
  }, database);
}
