"use client";

import { useRef, useState, type ChangeEvent } from "react";

import {
  ChevronLeftIcon,
  ChevronRightIcon,
} from "@/components/layout/nav-items";
import { ShellButton } from "@/components/shared/form-shell";
import { PageHeader } from "@/components/shared/page-header";
import { StatusPanel } from "@/components/shared/status-panel";
import { StepIndicator } from "@/components/shared/step-indicator";
import type { DraftSignerStepData } from "@/lib/envelopes";
import {
  duplicateCopyRecipientEmailMessage,
  duplicateSignerEmailMessage,
  missingOrganizationNameMessage,
  type ReplaceSignersResponse,
} from "@/lib/schemas/signer";
import { SIGNATURE_MEANING_DETAILS } from "@/lib/signature-meanings";
import { moveListedSigner, removeListedSigner } from "@/lib/signing-steps";
import {
  DEFAULT_MAX_SIGNERS_PER_ENVELOPE,
  MAX_COPY_RECIPIENTS_PER_ENVELOPE,
  signatureMeanings,
  type SignatureMeaning,
  type SignerKind,
} from "@/lib/types/domain";
import {
  RecipientSuggestions,
  useContactSuggestions,
  type ContactSuggestion,
} from "./recipient-autocomplete";
import { getSignerPalette } from "./signer-palette";

const envelopeSteps = ["Upload", "Signers", "Place fields", "Review"];
const validEmailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const genericSubmitError = "Something went wrong. Please try again.";

type SignersShellProps = {
  envelopeId: string;
  initialState?: "error";
  record?: DraftSignerStepData;
};

type SignerField = "email" | "name";

/** A signer's inputs that show an error once left. */
type SignerTouchedField = SignerField | "organizationName";

/** Who a signer signs as: themselves, or for an organization. */
type SignerKindFields = {
  kind: SignerKind;
  /** The organization a representative signs for. */
  organizationName: string;
  /** Their role or position there; may stay empty. */
  organizationRole: string;
};

type SignerChecks = {
  /** A new code typed by the sender. Empty means "no change". */
  accessCode: string;
  /** A code is saved on the server. */
  hasAccessCode: boolean;
  removeAccessCode: boolean;
  requireEmailCode: boolean;
  /** The sender picked "access code" (a saved code or one being typed). */
  wantsAccessCode: boolean;
  /** Part 11 mode: what this signature means (21 CFR 11.50). */
  signatureMeaning: SignatureMeaning | null;
};

type CompanySignerOption = DraftSignerStepData["companySigners"][number];

/** Fields for saving a recipient to the sender's contacts after Next. */
type ContactChoice = {
  /** Lowercased email of the suggestion the sender picked, if any. */
  contactEmail: string | null;
  saveToContacts: boolean;
};

type ShellSigner = SignerChecks &
  ContactChoice &
  SignerKindFields & {
    /** Set when this signer is one of the install's company signers. */
    companySignerId: string | null;
    email: string;
    localId: string;
    name: string;
    /** An approver approves or rejects, with no fields of their own. */
    role: "approver" | "signer";
    signerId?: string;
    touched: Record<SignerTouchedField, boolean>;
    /**
     * Signs at the same time as the signer above, in the same step of the
     * signing order. Ignored for the first signer, in Part 11 mode, and
     * while the signing order is off.
     */
    withPrevious: boolean;
  };

type SignerErrors = {
  accessCode?: string;
  email?: string;
  name?: string;
  organizationName?: string;
};

/** Someone who gets the finished document without signing it. */
type ShellCopyRecipient = ContactChoice & {
  email: string;
  localId: string;
  name: string;
  recipientId?: string;
  touched: Record<SignerField, boolean>;
};

type InitialModel = {
  copyRecipients: ShellCopyRecipient[];
  /** The draft already has more than one step of the signing order. */
  orderEnabled: boolean;
  showAllErrors: boolean;
  signers: ShellSigner[];
};

function createSigner(
  localId: string,
  overrides?: Partial<Omit<ShellSigner, "localId" | "touched">> & {
    touched?: Partial<Record<SignerTouchedField, boolean>>;
  },
): ShellSigner {
  return {
    accessCode: "",
    companySignerId: overrides?.companySignerId ?? null,
    contactEmail: null,
    email: overrides?.email ?? "",
    hasAccessCode: overrides?.hasAccessCode ?? false,
    kind: overrides?.kind ?? "person",
    localId,
    organizationName: overrides?.organizationName ?? "",
    organizationRole: overrides?.organizationRole ?? "",
    removeAccessCode: false,
    requireEmailCode: overrides?.requireEmailCode ?? false,
    saveToContacts: false,
    wantsAccessCode: overrides?.hasAccessCode ?? false,
    name: overrides?.name ?? "",
    role: overrides?.role ?? "signer",
    signatureMeaning: overrides?.signatureMeaning ?? null,
    signerId: overrides?.signerId,
    touched: {
      email: overrides?.touched?.email ?? false,
      name: overrides?.touched?.name ?? false,
      organizationName: overrides?.touched?.organizationName ?? false,
    },
    // A company signer always has a step of their own, at the end.
    withPrevious: overrides?.companySignerId
      ? false
      : (overrides?.withPrevious ?? false),
  };
}

/**
 * A company signer signs for the organization named in settings, with
 * their job title as the role; with no organization name, as a person.
 */
function companySignerKindFields(
  organizationName: string | null,
  jobTitle: string | null,
): SignerKindFields {
  return organizationName
    ? {
        kind: "representative",
        organizationName,
        organizationRole: jobTitle ?? "",
      }
    : { kind: "person", organizationName: "", organizationRole: "" };
}

function wantsSaveToContacts(
  entry: Pick<ContactChoice, "contactEmail" | "saveToContacts"> & {
    companySignerId?: string | null;
    email: string;
    name: string;
  },
) {
  const email = entry.email.trim().toLowerCase();

  return (
    entry.saveToContacts &&
    !entry.companySignerId &&
    entry.name.trim().length > 0 &&
    validEmailPattern.test(email) &&
    email !== entry.contactEmail
  );
}

/** Lets the sender tick "Save to contacts" for an address that is new. */
function canOfferSaveToContacts(
  entry: Pick<ContactChoice, "contactEmail"> & {
    companySignerId?: string | null;
    email: string;
    name: string;
  },
) {
  const email = entry.email.trim().toLowerCase();

  return (
    !entry.companySignerId &&
    entry.name.trim().length > 0 &&
    validEmailPattern.test(email) &&
    email !== entry.contactEmail
  );
}

async function saveContacts(
  entries: readonly ({
    email: string;
    name: string;
  } & Partial<SignerKindFields>)[],
) {
  // Best effort: a contact that already exists (409) or a failure never
  // stops the sender from moving on.
  await Promise.allSettled(
    entries.map((entry) =>
      fetch("/api/address-book", {
        body: JSON.stringify({
          email: entry.email.trim(),
          name: entry.name.trim(),
          ...(entry.kind
            ? kindFieldsForRequest(entry as SignerKindFields)
            : {}),
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
    ),
  );
}

/** The kind fields as the API takes them, trimmed, null when unused. */
function kindFieldsForRequest(fields: SignerKindFields) {
  const representative = fields.kind === "representative";

  return {
    kind: fields.kind,
    organizationName: representative ? fields.organizationName.trim() : null,
    organizationRole: representative
      ? fields.organizationRole.trim() || null
      : null,
  };
}

/**
 * Each signer's step of the signing order, from the list and its "at the
 * same time as the signer above" choices. With the signing order off
 * everyone is in step 1; in Part 11 mode every signer has a step of their
 * own.
 */
function computeSigningSteps(
  signers: readonly Pick<ShellSigner, "withPrevious">[],
  part11Mode: boolean,
  orderEnabled: boolean,
): number[] {
  const steps: number[] = [];

  if (!part11Mode && !orderEnabled) {
    return signers.map(() => 1);
  }

  for (const [index, signer] of signers.entries()) {
    const previous = steps[index - 1];

    steps.push(
      previous === undefined
        ? 1
        : signer.withPrevious && !part11Mode
          ? previous
          : previous + 1,
    );
  }

  return steps;
}

type SignerCheckChoice = "access_code" | "email_code" | "none";

// One check per signer. The server still honours both at once (the signer
// must then pass both), which older envelopes and API callers may have set.
const SIGNER_CHECK_CHOICES: readonly {
  label: string;
  value: SignerCheckChoice;
}[] = [
  { label: "No extra check", value: "none" },
  {
    label: "Email them a one-time code when they open the link",
    value: "email_code",
  },
  {
    label: "Ask for an access code you give them yourself",
    value: "access_code",
  },
];

function signerCheckChoice(
  signer: Pick<SignerChecks, "requireEmailCode" | "wantsAccessCode">,
): SignerCheckChoice | "both" {
  if (signer.requireEmailCode && signer.wantsAccessCode) {
    return "both";
  }

  return signer.requireEmailCode
    ? "email_code"
    : signer.wantsAccessCode
      ? "access_code"
      : "none";
}

function buildInitialModel(record?: DraftSignerStepData): InitialModel {
  const sorted =
    record?.signers.slice().sort((left, right) => left.order - right.order) ??
    [];
  const signers = sorted.map((signer, index) =>
    createSigner(signer.id, {
      companySignerId: signer.companySignerId,
      email: signer.email,
      hasAccessCode: signer.hasAccessCode,
      // A company signer follows the current settings and job title.
      ...(signer.companySignerId
        ? companySignerKindFields(
            record?.organizationName ?? null,
            record?.companySigners.find(
              (option) => option.id === signer.companySignerId,
            )?.jobTitle ??
              signer.organizationRole ??
              null,
          )
        : {
            kind: signer.kind ?? "person",
            organizationName: signer.organizationName ?? "",
            organizationRole: signer.organizationRole ?? "",
          }),
      name: signer.name,
      requireEmailCode: signer.requireEmailCode,
      role: signer.role,
      signatureMeaning: signer.signatureMeaning ?? null,
      signerId: signer.id,
      touched: { email: true, name: true },
      withPrevious: index > 0 && sorted[index - 1]?.step === signer.step,
    }),
  );

  return {
    copyRecipients: (record?.copyRecipients ?? []).map((recipient) => ({
      contactEmail: null,
      email: recipient.email,
      localId: recipient.id,
      name: recipient.name,
      recipientId: recipient.id,
      saveToContacts: false,
      touched: { email: true, name: true },
    })),
    orderEnabled: new Set(sorted.map((signer) => signer.step)).size > 1,
    showAllErrors: false,
    // The sender's own recipient comes first, so a draft that has only
    // company signers gets a blank signer ahead of them.
    signers:
      signers.length === 0
        ? [createSigner("signer-1")]
        : signers.every((signer) => signer.companySignerId)
          ? [createSigner("signer-new"), ...signers]
          : signers,
  };
}

function buildCopyRecipientErrors(
  copyRecipients: readonly ShellCopyRecipient[],
  signers: readonly ShellSigner[],
) {
  const errorsByLocalId: Record<string, SignerErrors> = {};
  const taken = new Set(
    signers
      .map((signer) => signer.email.trim().toLowerCase())
      .filter((email) => email.length > 0),
  );

  for (const recipient of copyRecipients) {
    const errors: SignerErrors = {};
    const normalizedEmail = recipient.email.trim().toLowerCase();

    if (recipient.name.trim().length === 0) {
      errors.name = "Name is required";
    }

    if (
      normalizedEmail.length === 0 ||
      !validEmailPattern.test(normalizedEmail)
    ) {
      errors.email = "Enter a valid email address";
    } else if (taken.has(normalizedEmail)) {
      errors.email = duplicateCopyRecipientEmailMessage;
    }

    taken.add(normalizedEmail);
    errorsByLocalId[recipient.localId] = errors;
  }

  return errorsByLocalId;
}

function buildSignerErrors(signers: readonly ShellSigner[]) {
  const errorsBySignerId: Record<string, SignerErrors> = {};
  const emailCounts = signers.reduce<Record<string, number>>(
    (counts, signer) => {
      const normalizedEmail = signer.email.trim().toLowerCase();

      if (normalizedEmail.length > 0) {
        counts[normalizedEmail] = (counts[normalizedEmail] ?? 0) + 1;
      }

      return counts;
    },
    {},
  );

  for (const signer of signers) {
    const signerErrors: SignerErrors = {};
    const normalizedName = signer.name.trim();
    const normalizedEmail = signer.email.trim().toLowerCase();

    if (normalizedName.length === 0) {
      signerErrors.name = "Name is required";
    }

    if (
      normalizedEmail.length === 0 ||
      !validEmailPattern.test(normalizedEmail)
    ) {
      signerErrors.email = "Enter a valid email address";
    } else if (emailCounts[normalizedEmail] > 1) {
      signerErrors.email = duplicateSignerEmailMessage;
    }

    const accessCode = signer.accessCode.trim();
    const keepsSavedCode = signer.hasAccessCode && !signer.removeAccessCode;

    if (signer.wantsAccessCode && accessCode.length === 0 && !keepsSavedCode) {
      signerErrors.accessCode = "Type the code you will give them";
    } else if (
      accessCode.length > 0 &&
      (accessCode.length < 4 || accessCode.length > 64)
    ) {
      signerErrors.accessCode = "Use 4 to 64 characters";
    }

    if (
      signer.kind === "representative" &&
      !signer.companySignerId &&
      signer.organizationName.trim().length === 0
    ) {
      signerErrors.organizationName = missingOrganizationNameMessage;
    }

    errorsBySignerId[signer.localId] = signerErrors;
  }

  return errorsBySignerId;
}

function hasSignerErrors(errors: SignerErrors) {
  return Boolean(
    errors.name || errors.email || errors.accessCode || errors.organizationName,
  );
}

function reorderSigners(
  signers: ShellSigner[],
  signerLocalId: string,
  direction: "earlier" | "later",
) {
  const signerIndex = signers.findIndex(
    (signer) => signer.localId === signerLocalId,
  );

  return moveListedSigner(signers, signerIndex, direction);
}

function buildSignerRequest(
  signers: readonly ShellSigner[],
  copyRecipients: readonly ShellCopyRecipient[],
  part11Mode: boolean,
  orderEnabled: boolean,
) {
  const steps = computeSigningSteps(signers, part11Mode, orderEnabled);

  return {
    copyRecipients: copyRecipients.map((recipient) => ({
      email: recipient.email,
      id: recipient.recipientId,
      name: recipient.name,
    })),
    signers: signers.map((signer, index) => ({
      accessCode:
        signer.wantsAccessCode && signer.accessCode.trim().length > 0
          ? signer.accessCode.trim()
          : signer.hasAccessCode &&
              (signer.removeAccessCode || !signer.wantsAccessCode)
            ? null
            : undefined,
      companySignerId: signer.companySignerId,
      email: signer.email,
      id: signer.signerId,
      ...kindFieldsForRequest(signer),
      name: signer.name,
      requireEmailCode: signer.requireEmailCode,
      // Part 11 mode has no approvers (envelopes.ts).
      role: part11Mode ? "signer" : signer.role,
      signatureMeaning: signer.signatureMeaning,
      signOrder: index + 1,
      signingStep: steps[index],
    })),
  };
}

async function parseJsonResponse<T>(
  response: Response,
): Promise<{ data: T | null; error: string | null }> {
  const payload = (await response.json().catch(() => null)) as
    { error?: string } | T | null;

  if (!response.ok) {
    return {
      data: null,
      error:
        payload &&
        typeof payload === "object" &&
        "error" in payload &&
        typeof payload.error === "string"
          ? payload.error
          : genericSubmitError,
    };
  }

  return {
    data: payload as T | null,
    error: null,
  };
}

/** A name or email input with contact suggestions while it has focus. */
function SuggestingInput({
  ariaInvalid,
  ariaLabel,
  disabled,
  onBlur,
  onChange,
  onPick,
  placeholder,
  readOnly = false,
  type,
  value,
}: {
  ariaInvalid: boolean;
  ariaLabel: string;
  disabled: boolean;
  onBlur: () => void;
  onChange: (value: string) => void;
  onPick: (suggestion: ContactSuggestion) => void;
  placeholder: string;
  readOnly?: boolean;
  type: "email" | "text";
  value: string;
}) {
  const [focused, setFocused] = useState(false);
  // The text a pick just filled in, so it does not search for itself.
  const [picked, setPicked] = useState<string | null>(null);
  const { clear, suggestions } = useContactSuggestions(value, {
    enabled: focused && !readOnly && !disabled && value !== picked,
  });

  return (
    <div className="relative">
      <input
        aria-invalid={ariaInvalid ? true : undefined}
        aria-label={ariaLabel}
        autoComplete="off"
        className="field-input"
        disabled={disabled}
        onBlur={() => {
          setFocused(false);
          onBlur();
        }}
        onChange={(event: ChangeEvent<HTMLInputElement>) =>
          onChange(event.target.value)
        }
        onFocus={() => setFocused(true)}
        onKeyDown={(event) => {
          if (event.key === "Escape") clear();
        }}
        placeholder={placeholder}
        readOnly={readOnly}
        type={type}
        value={value}
      />
      {focused && !readOnly ? (
        <RecipientSuggestions
          onDismiss={clear}
          onSelect={(suggestion) => {
            setPicked(type === "email" ? suggestion.email : suggestion.name);
            clear();
            onPick(suggestion);
          }}
          suggestions={suggestions}
        />
      ) : null}
    </div>
  );
}

function SaveToContactsCheckbox({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-[0.8125rem] font-semibold text-(--secondary)">
      <input
        aria-label={label}
        checked={checked}
        className="size-4 shrink-0 cursor-pointer accent-(--accent)"
        disabled={disabled}
        onChange={(event: ChangeEvent<HTMLInputElement>) =>
          onChange(event.target.checked)
        }
        type="checkbox"
      />
      Save to contacts
    </label>
  );
}

function SignerCard({
  canMoveEarlier,
  canMoveLater,
  canRemove,
  disabled = false,
  emailError,
  index,
  nameError,
  onChange,
  onBlur,
  onChecksChange,
  onCompanySignerChange,
  onContactChoice,
  onKindChange,
  onMove,
  onPick,
  onRemove,
  onRoleChange,
  onTogetherChange,
  accessCodeError,
  companySigners,
  orderEnabled,
  organizationNameError,
  part11Mode = false,
  previousStepLabel,
  showStep,
  signer,
  step,
  stepSize,
}: {
  accessCodeError?: string;
  companySigners: readonly CompanySignerOption[];
  onCompanySignerChange: (companySigner: CompanySignerOption) => void;
  onContactChoice: (saveToContacts: boolean) => void;
  onKindChange: (patch: Partial<SignerKindFields>) => void;
  onPick: (suggestion: ContactSuggestion) => void;
  /** The signing order is on, or Part 11 mode needs it. */
  orderEnabled: boolean;
  organizationNameError?: string;
  part11Mode?: boolean;
  /** Who signs in the step before this signer's, as "Signer 2". */
  previousStepLabel: string | null;
  /** Some signers share a step, so every card says which step it is in. */
  showStep: boolean;
  /** This signer's step of the signing order. */
  step: number;
  /** How many signers are in that step. */
  stepSize: number;
  onTogetherChange: (together: boolean) => void;
  onRoleChange: (role: ShellSigner["role"]) => void;
  onChecksChange: (patch: Partial<SignerChecks>) => void;
  canMoveEarlier: boolean;
  canMoveLater: boolean;
  canRemove: boolean;
  disabled?: boolean;
  emailError?: string;
  index: number;
  nameError?: string;
  onChange: (field: SignerField, value: string) => void;
  onBlur: (field: SignerTouchedField) => void;
  onMove: (direction: "earlier" | "later") => void;
  onRemove: () => void;
  signer: ShellSigner;
}) {
  const keepsSavedCode = signer.hasAccessCode && !signer.removeAccessCode;
  const checkChoice = signerCheckChoice(signer);
  const choosePatch = (choice: SignerCheckChoice): Partial<SignerChecks> =>
    choice === "access_code"
      ? {
          removeAccessCode: false,
          requireEmailCode: false,
          wantsAccessCode: true,
        }
      : {
          accessCode: "",
          removeAccessCode: signer.hasAccessCode,
          requireEmailCode: choice === "email_code",
          wantsAccessCode: false,
        };
  const palette = getSignerPalette(index);
  const order = index + 1;
  const isCompanySigner = signer.companySignerId !== null;
  const together =
    index > 0 && signer.withPrevious && !part11Mode && !isCompanySigner;
  const previous = previousStepLabel ?? `Signer ${String(order - 1)}`;
  const finishes = previous.includes(" and ") ? "finish" : "finishes";
  let routeLabel: string;

  if (!orderEnabled) {
    routeLabel = "Receives the invitation when you send.";
  } else if (step === 1) {
    routeLabel =
      stepSize > 1
        ? "Receives the invitation immediately after send, and signs at the same time as the others in step 1."
        : "Receives the invitation immediately after send.";
  } else if (together) {
    routeLabel = `Signs at the same time as Signer ${String(order - 1)}, once ${previous} ${finishes}.`;
  } else {
    routeLabel = `Receives the document after ${previous} ${finishes}.`;
  }

  return (
    <li className="well p-4 sm:p-5">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5">
            <span
              className="pill"
              style={{
                backgroundColor: palette.tint,
                color: palette.color,
              }}
            >
              <span
                aria-hidden="true"
                className="size-2 rounded-full"
                style={{ backgroundColor: palette.color }}
              />
              Signer {order}
              {signer.role === "approver" && !part11Mode ? " · Approver" : ""}
              {showStep ? ` · Step ${String(step)}` : ""}
            </span>
            {isCompanySigner ? (
              <span className="pill pill-neutral ml-2">Company signer</span>
            ) : null}
            <p className="text-[0.8125rem] leading-5 text-(--secondary)">
              {routeLabel}
            </p>
            {!part11Mode && !isCompanySigner ? (
              <label className="flex items-center gap-2 text-[0.8125rem] font-semibold text-(--secondary)">
                <select
                  aria-label={`Signer ${order} role`}
                  className="field-input min-h-9 py-1"
                  disabled={disabled}
                  onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                    onRoleChange(
                      event.target.value === "approver" ? "approver" : "signer",
                    )
                  }
                  value={signer.role}
                >
                  <option value="signer">Signs the document</option>
                  <option value="approver">
                    Approves or rejects it (no fields)
                  </option>
                </select>
              </label>
            ) : null}
            {isCompanySigner ? (
              <label className="flex items-center gap-2 text-[0.8125rem] font-semibold text-(--secondary)">
                <select
                  aria-label={`Signer ${order} company signer`}
                  className="field-input min-h-9 py-1"
                  disabled={disabled}
                  onChange={(event: ChangeEvent<HTMLSelectElement>) => {
                    const chosen = companySigners.find(
                      (option) => option.id === event.target.value,
                    );

                    if (chosen) {
                      onCompanySignerChange(chosen);
                    }
                  }}
                  value={signer.companySignerId ?? ""}
                >
                  {companySigners.some(
                    (option) => option.id === signer.companySignerId,
                  ) ? null : (
                    <option value={signer.companySignerId ?? ""}>
                      {signer.name}
                    </option>
                  )}
                  {companySigners.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.jobTitle
                        ? `${option.name} — ${option.jobTitle}`
                        : option.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {index > 0 && orderEnabled && !part11Mode && !isCompanySigner ? (
              <label className="flex items-center gap-2 text-[0.8125rem] font-semibold text-(--secondary)">
                <input
                  checked={signer.withPrevious}
                  className="size-4 shrink-0 cursor-pointer accent-(--accent)"
                  disabled={disabled}
                  onChange={(event: ChangeEvent<HTMLInputElement>) =>
                    onTogetherChange(event.target.checked)
                  }
                  type="checkbox"
                />
                Sign at the same time as Signer {order - 1}
              </label>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              aria-label={`Move signer ${order} earlier`}
              className="btn-quiet"
              disabled={disabled || !canMoveEarlier}
              onClick={() => onMove("earlier")}
              type="button"
            >
              <ChevronLeftIcon aria-hidden="true" className="-ml-1 size-4" />
              Earlier
            </button>
            <button
              aria-label={`Move signer ${order} later`}
              className="btn-quiet"
              disabled={disabled || !canMoveLater}
              onClick={() => onMove("later")}
              type="button"
            >
              Later
              <ChevronRightIcon aria-hidden="true" className="-mr-1 size-4" />
            </button>
            <button
              aria-label={`Remove signer ${order}`}
              className="btn-quiet btn-quiet-danger"
              disabled={disabled || !canRemove}
              onClick={onRemove}
              type="button"
            >
              Remove
            </button>
          </div>
        </div>

        <div className="grid gap-x-4 gap-y-1 md:grid-cols-2">
          <label className="grid auto-rows-min gap-1.5">
            <span className="text-[0.8125rem] font-semibold text-(--secondary)">
              Name
            </span>
            <SuggestingInput
              ariaInvalid={Boolean(nameError)}
              ariaLabel={`Signer ${order} name`}
              disabled={disabled}
              onBlur={() => onBlur("name")}
              onChange={(value) => onChange("name", value)}
              onPick={onPick}
              placeholder="Jane Smith"
              readOnly={isCompanySigner}
              type="text"
              value={signer.name}
            />
            <span
              aria-live="polite"
              className={`min-h-4 text-xs font-semibold text-(--danger) ${
                nameError ? "" : "invisible"
              }`}
              role={nameError ? "alert" : undefined}
            >
              {nameError ?? " "}
            </span>
          </label>

          <label className="grid auto-rows-min gap-1.5">
            <span className="text-[0.8125rem] font-semibold text-(--secondary)">
              Email
            </span>
            <SuggestingInput
              ariaInvalid={Boolean(emailError)}
              ariaLabel={`Signer ${order} email`}
              disabled={disabled}
              onBlur={() => onBlur("email")}
              onChange={(value) => onChange("email", value)}
              onPick={onPick}
              placeholder="jane@company.com"
              readOnly={isCompanySigner}
              type="email"
              value={signer.email}
            />
            <span
              aria-live="polite"
              className={`min-h-4 text-xs font-semibold text-(--danger) ${
                emailError ? "" : "invisible"
              }`}
              role={emailError ? "alert" : undefined}
            >
              {emailError ?? " "}
            </span>
          </label>
        </div>

        {isCompanySigner ? (
          <p className="text-[0.8125rem] leading-5 text-(--secondary)">
            {signer.kind === "representative" ? (
              <>
                Signs as a representative of{" "}
                <span className="font-semibold text-(--fg)">
                  {signer.organizationName}
                </span>
                {signer.organizationRole ? `, ${signer.organizationRole}` : ""}.
              </>
            ) : (
              <>
                Signs as a private person. Set the organization name in Settings
                to have company signers sign for it.
              </>
            )}
          </p>
        ) : (
          <div className="grid gap-3">
            <div
              aria-label={`Signer ${order} kind`}
              className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-(--fg)"
              role="radiogroup"
            >
              {(
                [
                  { label: "Private person", value: "person" },
                  {
                    label: "Organization representative",
                    value: "representative",
                  },
                ] as const
              ).map((choice) => (
                <label className="flex items-center gap-2" key={choice.value}>
                  <input
                    checked={signer.kind === choice.value}
                    className="size-4.5 shrink-0 cursor-pointer accent-(--accent)"
                    disabled={disabled}
                    name={`signer-${signer.localId}-kind`}
                    onChange={() => onKindChange({ kind: choice.value })}
                    type="radio"
                    value={choice.value}
                  />
                  <span>{choice.label}</span>
                </label>
              ))}
            </div>
            {signer.kind === "representative" ? (
              <div className="grid gap-x-4 gap-y-1 md:grid-cols-2">
                <label className="grid auto-rows-min gap-1.5">
                  <span className="text-[0.8125rem] font-semibold text-(--secondary)">
                    Organization name
                  </span>
                  <input
                    aria-invalid={organizationNameError ? true : undefined}
                    aria-label={`Signer ${order} organization name`}
                    aria-required="true"
                    className="field-input"
                    disabled={disabled}
                    maxLength={160}
                    onBlur={() => onBlur("organizationName")}
                    onChange={(event: ChangeEvent<HTMLInputElement>) =>
                      onKindChange({ organizationName: event.target.value })
                    }
                    placeholder="Acme Ltd"
                    type="text"
                    value={signer.organizationName}
                  />
                  <span
                    aria-live="polite"
                    className={`min-h-4 text-xs font-semibold text-(--danger) ${
                      organizationNameError ? "" : "invisible"
                    }`}
                    role={organizationNameError ? "alert" : undefined}
                  >
                    {organizationNameError ?? " "}
                  </span>
                </label>
                <label className="grid auto-rows-min gap-1.5">
                  <span className="text-[0.8125rem] font-semibold text-(--secondary)">
                    Role or position{" "}
                    <span className="font-normal">(optional)</span>
                  </span>
                  <input
                    aria-label={`Signer ${order} position`}
                    className="field-input"
                    disabled={disabled}
                    maxLength={120}
                    onChange={(event: ChangeEvent<HTMLInputElement>) =>
                      onKindChange({ organizationRole: event.target.value })
                    }
                    placeholder="Managing director"
                    type="text"
                    value={signer.organizationRole}
                  />
                </label>
              </div>
            ) : null}
          </div>
        )}

        {canOfferSaveToContacts(signer) ? (
          <SaveToContactsCheckbox
            checked={signer.saveToContacts}
            disabled={disabled}
            label={`Save signer ${order} to contacts`}
            onChange={onContactChoice}
          />
        ) : null}

        {part11Mode ? (
          <label className="grid gap-2 rounded-2xl bg-white p-4 text-sm text-(--fg) sm:p-5">
            <span className="font-bold text-(--fg)">
              What this signature means
            </span>
            <span className="text-[0.8125rem] leading-5 text-(--secondary)">
              Part 11 mode is on. The meaning is printed beside the signature
              with the signer&apos;s name and the time. The signer needs an
              account here with a confirmed email address, and an administrator
              must have confirmed who they are.
            </span>
            <select
              aria-invalid={!signer.signatureMeaning ? true : undefined}
              aria-label={`Signer ${order} signature meaning`}
              className="field-input"
              disabled={disabled}
              onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                onChecksChange({
                  signatureMeaning: (
                    signatureMeanings as readonly string[]
                  ).includes(event.target.value)
                    ? (event.target.value as SignatureMeaning)
                    : null,
                })
              }
              value={signer.signatureMeaning ?? ""}
            >
              <option value="">Choose a meaning</option>
              {signatureMeanings.map((meaning) => (
                <option key={meaning} value={meaning}>
                  {SIGNATURE_MEANING_DETAILS[meaning].label}
                </option>
              ))}
            </select>
            {signer.signatureMeaning ? (
              <span className="text-[0.8125rem] leading-5 text-(--secondary)">
                {SIGNATURE_MEANING_DETAILS[signer.signatureMeaning].statement}
              </span>
            ) : null}
          </label>
        ) : null}

        <fieldset className="grid gap-3 rounded-2xl bg-white p-4 text-sm text-(--fg) sm:p-5">
          <legend className="sr-only">Extra check before signing</legend>
          <p className="font-bold text-(--fg)">
            Extra check before signing{" "}
            <span className="font-normal text-(--secondary)">(optional)</span>
          </p>
          <p className="text-[0.8125rem] leading-5 text-(--secondary)">
            By default anyone holding the emailed link can sign. Pick a check
            when the signer&apos;s identity matters.
          </p>
          {checkChoice === "both" ? (
            <p className="text-[0.8125rem] leading-5 text-(--secondary)">
              This signer has both an emailed code and an access code, so they
              must pass both. Picking one option below removes the other.
            </p>
          ) : null}
          <div className="grid gap-2" role="radiogroup">
            {SIGNER_CHECK_CHOICES.map((choice) => (
              <label className="flex items-start gap-3" key={choice.value}>
                <input
                  aria-label={`Signer ${order} check: ${choice.label}`}
                  checked={checkChoice === choice.value}
                  className="mt-0.5 size-4.5 shrink-0 cursor-pointer accent-(--accent)"
                  disabled={disabled}
                  name={`signer-${signer.localId}-check`}
                  onChange={() => onChecksChange(choosePatch(choice.value))}
                  type="radio"
                  value={choice.value}
                />
                <span>{choice.label}</span>
              </label>
            ))}
          </div>
          {signer.wantsAccessCode ? (
            <label className="grid gap-2">
              <span className="text-[0.8125rem] font-semibold text-(--secondary)">
                Access code you will give them yourself, for example by phone
                {keepsSavedCode
                  ? " (a code is set; type a new one to change it)"
                  : ""}
              </span>
              <input
                aria-invalid={accessCodeError ? true : undefined}
                aria-label={`Signer ${order} access code`}
                autoComplete="off"
                className="field-input"
                disabled={disabled}
                maxLength={64}
                onChange={(event: ChangeEvent<HTMLInputElement>) =>
                  onChecksChange({ accessCode: event.target.value })
                }
                placeholder={
                  keepsSavedCode ? "••••••" : "At least 4 characters"
                }
                type="text"
                value={signer.accessCode}
              />
              {accessCodeError ? (
                <span
                  className="text-xs font-semibold text-(--danger)"
                  role="alert"
                >
                  {accessCodeError}
                </span>
              ) : null}
            </label>
          ) : null}
        </fieldset>
      </div>
    </li>
  );
}

function CopyRecipientCard({
  disabled = false,
  emailError,
  index,
  nameError,
  onBlur,
  onChange,
  onContactChoice,
  onPick,
  onRemove,
  recipient,
}: {
  onContactChoice: (saveToContacts: boolean) => void;
  onPick: (suggestion: ContactSuggestion) => void;
  disabled?: boolean;
  emailError?: string;
  index: number;
  nameError?: string;
  onBlur: (field: SignerField) => void;
  onChange: (field: SignerField, value: string) => void;
  onRemove: () => void;
  recipient: ShellCopyRecipient;
}) {
  const position = index + 1;

  return (
    <li className="well p-4 sm:p-5">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <span className="pill pill-neutral">Copy {position}</span>
          <button
            aria-label={`Remove copy recipient ${position}`}
            className="btn-quiet btn-quiet-danger"
            disabled={disabled}
            onClick={onRemove}
            type="button"
          >
            Remove
          </button>
        </div>

        <div className="grid gap-x-4 gap-y-1 md:grid-cols-2">
          <label className="grid auto-rows-min gap-1.5">
            <span className="text-[0.8125rem] font-semibold text-(--secondary)">
              Name
            </span>
            <SuggestingInput
              ariaInvalid={Boolean(nameError)}
              ariaLabel={`Copy recipient ${position} name`}
              disabled={disabled}
              onBlur={() => onBlur("name")}
              onChange={(value) => onChange("name", value)}
              onPick={onPick}
              placeholder="Alex Jones"
              type="text"
              value={recipient.name}
            />
            <span
              aria-live="polite"
              className={`min-h-4 text-xs font-semibold text-(--danger) ${
                nameError ? "" : "invisible"
              }`}
              role={nameError ? "alert" : undefined}
            >
              {nameError ?? " "}
            </span>
          </label>

          <label className="grid auto-rows-min gap-1.5">
            <span className="text-[0.8125rem] font-semibold text-(--secondary)">
              Email
            </span>
            <SuggestingInput
              ariaInvalid={Boolean(emailError)}
              ariaLabel={`Copy recipient ${position} email`}
              disabled={disabled}
              onBlur={() => onBlur("email")}
              onChange={(value) => onChange("email", value)}
              onPick={onPick}
              placeholder="alex@company.com"
              type="email"
              value={recipient.email}
            />
            <span
              aria-live="polite"
              className={`min-h-4 text-xs font-semibold text-(--danger) ${
                emailError ? "" : "invisible"
              }`}
              role={emailError ? "alert" : undefined}
            >
              {emailError ?? " "}
            </span>
          </label>
        </div>

        {canOfferSaveToContacts(recipient) ? (
          <SaveToContactsCheckbox
            checked={recipient.saveToContacts}
            disabled={disabled}
            label={`Save copy recipient ${position} to contacts`}
            onChange={onContactChoice}
          />
        ) : null}
      </div>
    </li>
  );
}

export function SignersShell({
  envelopeId,
  initialState,
  record,
}: SignersShellProps) {
  const initialModel = buildInitialModel(record);
  const [signers, setSigners] = useState(initialModel.signers);
  const [copyRecipients, setCopyRecipients] = useState(
    initialModel.copyRecipients,
  );
  const nextCopyRecipientNumberRef = useRef(
    initialModel.copyRecipients.length + 1,
  );
  const [showAllErrors, setShowAllErrors] = useState(
    initialModel.showAllErrors,
  );
  const [orderChoice, setOrderChoice] = useState(initialModel.orderEnabled);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const nextSignerNumberRef = useRef(initialModel.signers.length + 1);

  const errorsBySignerId = buildSignerErrors(signers);
  const errorsByCopyRecipientId = buildCopyRecipientErrors(
    copyRecipients,
    signers,
  );
  const maxSigners = record?.maxSigners ?? DEFAULT_MAX_SIGNERS_PER_ENVELOPE;
  const part11Mode = record?.part11Mode ?? false;
  // Part 11 signs one signer after another, so its order is always on.
  const orderEnabled = part11Mode || orderChoice;
  const organizationName = record?.organizationName ?? null;
  const canAddSigner = signers.length < maxSigners;
  const companySigners = record?.companySigners ?? [];
  const canAddCompanySigner =
    companySigners.length > 0 &&
    signers.length < maxSigners &&
    signers.every((signer) => !signer.companySignerId);
  const signingSteps = computeSigningSteps(signers, part11Mode, orderEnabled);
  const hasSharedStep = new Set(signingSteps).size < signingSteps.length;

  /** "Signer 2", or "Signers 2 and 3", for the signers of one step. */
  function describeStep(step: number): string | null {
    const places = signingSteps.flatMap((entry, index) =>
      entry === step ? [String(index + 1)] : [],
    );

    if (places.length === 0) {
      return null;
    }

    return places.length === 1
      ? `Signer ${places[0]}`
      : `Signers ${places.slice(0, -1).join(", ")} and ${places[places.length - 1]}`;
  }
  const canAddCopyRecipient =
    copyRecipients.length < MAX_COPY_RECIPIENTS_PER_ENVELOPE;
  const canContinue =
    signers.length > 0 &&
    signers.every(
      (signer) => !hasSignerErrors(errorsBySignerId[signer.localId] ?? {}),
    ) &&
    copyRecipients.every(
      (recipient) =>
        !hasSignerErrors(errorsByCopyRecipientId[recipient.localId] ?? {}),
    ) &&
    (!record?.part11Mode ||
      signers.every((signer) => signer.signatureMeaning !== null));

  function clearSubmitError() {
    setSubmissionError(null);
  }

  function handleSignerChange(
    signerLocalId: string,
    field: SignerField,
    value: string,
  ) {
    clearSubmitError();
    setShowAllErrors(false);
    setSigners((currentSigners) =>
      currentSigners.map((signer) =>
        signer.localId === signerLocalId
          ? {
              ...signer,
              [field]: value,
            }
          : signer,
      ),
    );
  }

  function handleSignerChecksChange(
    signerLocalId: string,
    patch: Partial<SignerChecks & Pick<ShellSigner, "role">>,
  ) {
    clearSubmitError();
    setSigners((currentSigners) =>
      currentSigners.map((signer) =>
        signer.localId === signerLocalId ? { ...signer, ...patch } : signer,
      ),
    );
  }

  function handleSignerTogetherChange(
    signerLocalId: string,
    together: boolean,
  ) {
    clearSubmitError();
    setSigners((currentSigners) =>
      currentSigners.map((signer) =>
        signer.localId === signerLocalId
          ? { ...signer, withPrevious: together }
          : signer,
      ),
    );
  }

  function handleOrderChange(enabled: boolean) {
    if (part11Mode) {
      return;
    }

    clearSubmitError();
    setOrderChoice(enabled);

    // Turning it on gives each signer their own step, in list order.
    if (enabled) {
      setSigners((currentSigners) =>
        currentSigners.map((signer) => ({ ...signer, withPrevious: false })),
      );
    }
  }

  function handleSignerKindChange(
    signerLocalId: string,
    patch: Partial<SignerKindFields>,
  ) {
    clearSubmitError();
    setSigners((currentSigners) =>
      currentSigners.map((signer) =>
        signer.localId === signerLocalId ? { ...signer, ...patch } : signer,
      ),
    );
  }

  function handleSignerBlur(signerLocalId: string, field: SignerTouchedField) {
    setSigners((currentSigners) =>
      currentSigners.map((signer) =>
        signer.localId === signerLocalId
          ? {
              ...signer,
              touched: {
                ...signer.touched,
                [field]: true,
              },
            }
          : signer,
      ),
    );
  }

  function handleAddCopyRecipient() {
    if (!canAddCopyRecipient || isSubmitting) {
      return;
    }

    clearSubmitError();
    const number = nextCopyRecipientNumberRef.current;
    nextCopyRecipientNumberRef.current += 1;
    setCopyRecipients((current) => [
      ...current,
      {
        contactEmail: null,
        email: "",
        localId: `copy-${number}`,
        name: "",
        saveToContacts: false,
        touched: { email: false, name: false },
      },
    ]);
  }

  function handleCopyRecipientChange(
    localId: string,
    patch: Partial<
      Pick<
        ShellCopyRecipient,
        "contactEmail" | "email" | "name" | "saveToContacts" | "touched"
      >
    >,
  ) {
    clearSubmitError();
    setShowAllErrors(false);
    setCopyRecipients((current) =>
      current.map((recipient) =>
        recipient.localId === localId ? { ...recipient, ...patch } : recipient,
      ),
    );
  }

  function handleCopyRecipientPick(
    localId: string,
    suggestion: ContactSuggestion,
  ) {
    handleCopyRecipientChange(localId, {
      contactEmail: suggestion.email.toLowerCase(),
      email: suggestion.email,
      name: suggestion.name,
      saveToContacts: false,
      touched: { email: true, name: true },
    });
  }

  function handleCopyRecipientBlur(localId: string, field: SignerField) {
    setCopyRecipients((current) =>
      current.map((recipient) =>
        recipient.localId === localId
          ? { ...recipient, touched: { ...recipient.touched, [field]: true } }
          : recipient,
      ),
    );
  }

  function handleRemoveCopyRecipient(localId: string) {
    if (isSubmitting) {
      return;
    }

    clearSubmitError();
    setCopyRecipients((current) =>
      current.filter((recipient) => recipient.localId !== localId),
    );
  }

  function handleSignerPick(
    signerLocalId: string,
    suggestion: ContactSuggestion,
  ) {
    clearSubmitError();
    setShowAllErrors(false);
    setSigners((currentSigners) =>
      currentSigners.map((signer) =>
        signer.localId === signerLocalId
          ? {
              ...signer,
              contactEmail: suggestion.email.toLowerCase(),
              email: suggestion.email,
              kind: suggestion.kind,
              name: suggestion.name,
              organizationName: suggestion.organizationName ?? "",
              organizationRole: suggestion.organizationRole ?? "",
              saveToContacts: false,
              touched: { ...signer.touched, email: true, name: true },
            }
          : signer,
      ),
    );
  }

  function handleSignerContactChoice(
    signerLocalId: string,
    saveToContacts: boolean,
  ) {
    setSigners((currentSigners) =>
      currentSigners.map((signer) =>
        signer.localId === signerLocalId
          ? { ...signer, saveToContacts }
          : signer,
      ),
    );
  }

  function handleCompanySignerChange(
    signerLocalId: string,
    companySigner: CompanySignerOption,
  ) {
    clearSubmitError();
    setSigners((currentSigners) =>
      currentSigners.map((signer) =>
        signer.localId === signerLocalId
          ? {
              ...signer,
              companySignerId: companySigner.id,
              email: companySigner.email,
              name: companySigner.name,
              ...companySignerKindFields(
                organizationName,
                companySigner.jobTitle,
              ),
            }
          : signer,
      ),
    );
  }

  function handleAddSigner() {
    if (!canAddSigner || isSubmitting) {
      return;
    }

    clearSubmitError();
    const nextSignerNumber = nextSignerNumberRef.current;
    nextSignerNumberRef.current += 1;
    // Company signers stay last, so a new signer goes in before them.
    setSigners((currentSigners) => {
      const firstCompanyIndex = currentSigners.findIndex(
        (signer) => signer.companySignerId,
      );
      const insertAt =
        firstCompanyIndex === -1 ? currentSigners.length : firstCompanyIndex;

      return [
        ...currentSigners.slice(0, insertAt),
        createSigner(`signer-${nextSignerNumber}`),
        ...currentSigners.slice(insertAt),
      ];
    });
  }

  function handleAddCompanySigner() {
    const defaultSigner = companySigners[0];

    if (!canAddCompanySigner || !defaultSigner || isSubmitting) {
      return;
    }

    clearSubmitError();
    const nextSignerNumber = nextSignerNumberRef.current;
    nextSignerNumberRef.current += 1;
    setSigners((currentSigners) => [
      ...currentSigners,
      createSigner(`signer-${nextSignerNumber}`, {
        companySignerId: defaultSigner.id,
        email: defaultSigner.email,
        name: defaultSigner.name,
        ...companySignerKindFields(organizationName, defaultSigner.jobTitle),
        touched: { email: true, name: true },
      }),
    ]);
  }

  function handleRemoveSigner(signerLocalId: string) {
    if (isSubmitting) {
      return;
    }

    clearSubmitError();
    setSigners((currentSigners) =>
      currentSigners.length === 1
        ? currentSigners
        : removeListedSigner(
            currentSigners,
            currentSigners.findIndex(
              (signer) => signer.localId === signerLocalId,
            ),
          ),
    );
  }

  function handleMoveSigner(
    signerLocalId: string,
    direction: "earlier" | "later",
  ) {
    if (isSubmitting) {
      return;
    }

    clearSubmitError();
    setSigners((currentSigners) =>
      reorderSigners(currentSigners, signerLocalId, direction),
    );
  }

  async function handleContinue() {
    setShowAllErrors(true);

    if (!canContinue || isSubmitting) {
      return;
    }

    clearSubmitError();
    setIsSubmitting(true);

    try {
      const response = await fetch(`/api/envelopes/${envelopeId}/signers`, {
        body: JSON.stringify(
          buildSignerRequest(signers, copyRecipients, part11Mode, orderEnabled),
        ),
        headers: {
          "content-type": "application/json",
        },
        method: "PUT",
      });
      const payload = await parseJsonResponse<ReplaceSignersResponse>(response);

      if (payload.error) {
        setSubmissionError(payload.error);
        return;
      }

      await saveContacts([
        ...signers.filter(wantsSaveToContacts),
        ...copyRecipients.filter(wantsSaveToContacts),
      ]);

      window.location.assign(
        payload.data?.redirectPath ?? `/envelopes/${envelopeId}/prepare`,
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  if (initialState === "error") {
    return (
      <div className="space-y-5">
        <PageHeader
          description="Step 2 of 4 - Add signers"
          title="New envelope"
        />
        <StepIndicator current={2} steps={envelopeSteps} />
        <StatusPanel
          action={{
            href: `/envelopes/${envelopeId}/signers`,
            label: "Retry",
          }}
          description="We couldn't load this draft's signer list. Try again and confirm the upload step completed successfully."
          title="Couldn't load signer setup"
          tone="error"
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        description="Step 2 of 4 - Add signers"
        title="New envelope"
      />

      <StepIndicator current={2} steps={envelopeSteps} />

      <section
        className="panel p-5 sm:p-8"
        data-animate="enter"
        data-animate-delay="2"
      >
        <div className="space-y-5">
          <div className="space-y-1">
            <h2 className="text-lg font-extrabold text-(--fg)">
              {orderEnabled
                ? "Signers will receive the document in this order."
                : "Who signs this document"}
            </h2>
            <p className="text-sm leading-6 text-(--secondary)">
              Up to {maxSigners} signers per document.
              {orderEnabled
                ? part11Mode
                  ? " In Part 11 mode each signer signs after the one before."
                  : " Signers who sign at the same time are invited together, and the next signer is invited once they have all signed."
                : ""}
            </p>
          </div>

          <div className="well grid gap-2 p-4 sm:p-5">
            <label className="flex items-center gap-3 text-sm font-bold text-(--fg)">
              <button
                aria-checked={orderEnabled}
                aria-label="Set signing order"
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition disabled:cursor-not-allowed disabled:opacity-60 ${
                  orderEnabled ? "bg-(--accent)" : "bg-(--border-strong)"
                }`}
                disabled={part11Mode || isSubmitting}
                onClick={() => handleOrderChange(!orderEnabled)}
                role="switch"
                type="button"
              >
                <span
                  aria-hidden="true"
                  className={`inline-block size-5 rounded-full bg-white shadow transition ${
                    orderEnabled ? "translate-x-5.5" : "translate-x-0.5"
                  }`}
                />
              </button>
              <span aria-hidden="true">Set signing order</span>
            </label>
            <p className="text-[0.8125rem] leading-5 text-(--secondary)">
              {part11Mode
                ? "Part 11 envelopes are signed one signer after another."
                : orderEnabled
                  ? "Each signer is invited once the signers before them have signed."
                  : "Everyone receives the invitation when you send."}
            </p>
            {record?.signingProviderName &&
            !part11Mode &&
            (!orderEnabled || hasSharedStep) ? (
              <p className="text-[0.8125rem] leading-5 text-(--secondary)">
                Advanced and qualified signatures need each signer in their own
                step; turn on the signing order to use them.
              </p>
            ) : null}
          </div>

          {submissionError ? (
            <div className="notice notice-danger" role="alert">
              <p>{submissionError}</p>
            </div>
          ) : null}

          <ol className="space-y-3">
            {signers.map((signer, index) => {
              const signerErrors = errorsBySignerId[signer.localId] ?? {};
              const nameError =
                showAllErrors || signer.touched.name
                  ? signerErrors.name
                  : undefined;
              const emailError =
                showAllErrors || signer.touched.email
                  ? signerErrors.email
                  : undefined;

              return (
                <SignerCard
                  canMoveEarlier={index > 0 && !signer.companySignerId}
                  canMoveLater={
                    index < signers.length - 1 &&
                    !signer.companySignerId &&
                    !signers[index + 1]?.companySignerId
                  }
                  companySigners={companySigners}
                  canRemove={signers.length > 1}
                  disabled={isSubmitting}
                  emailError={emailError}
                  index={index}
                  key={signer.localId}
                  nameError={nameError}
                  onChange={(field, value) =>
                    handleSignerChange(signer.localId, field, value)
                  }
                  onBlur={(field) => handleSignerBlur(signer.localId, field)}
                  onCompanySignerChange={(companySigner) =>
                    handleCompanySignerChange(signer.localId, companySigner)
                  }
                  onContactChoice={(save) =>
                    handleSignerContactChoice(signer.localId, save)
                  }
                  onKindChange={(patch) =>
                    handleSignerKindChange(signer.localId, patch)
                  }
                  orderEnabled={orderEnabled}
                  organizationNameError={
                    showAllErrors || signer.touched.organizationName
                      ? signerErrors.organizationName
                      : undefined
                  }
                  onPick={(suggestion) =>
                    handleSignerPick(signer.localId, suggestion)
                  }
                  accessCodeError={errorsBySignerId[signer.localId]?.accessCode}
                  onChecksChange={(patch) =>
                    handleSignerChecksChange(signer.localId, patch)
                  }
                  onMove={(direction) =>
                    handleMoveSigner(signer.localId, direction)
                  }
                  onRemove={() => handleRemoveSigner(signer.localId)}
                  onRoleChange={(role) =>
                    handleSignerChecksChange(signer.localId, { role })
                  }
                  onTogetherChange={(together) =>
                    handleSignerTogetherChange(signer.localId, together)
                  }
                  part11Mode={part11Mode}
                  previousStepLabel={describeStep(
                    (signingSteps[index] ?? 1) - 1,
                  )}
                  showStep={hasSharedStep}
                  signer={signer}
                  step={signingSteps[index] ?? index + 1}
                  stepSize={
                    signingSteps.filter(
                      (step) => step === (signingSteps[index] ?? index + 1),
                    ).length
                  }
                />
              );
            })}
          </ol>

          <div className="flex flex-wrap items-center gap-3">
            <button
              className="inline-flex min-h-11 items-center justify-center rounded-[0.875rem] bg-(--accent-soft) px-4.5 text-sm font-bold text-(--accent-ink) transition hover:bg-(--accent-soft-hover) disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!canAddSigner || isSubmitting}
              onClick={handleAddSigner}
              type="button"
            >
              + Add another signer
            </button>
            {companySigners.length > 0 ? (
              <button
                className="btn-quiet min-h-11 px-4.5"
                disabled={!canAddCompanySigner || isSubmitting}
                onClick={handleAddCompanySigner}
                type="button"
              >
                + Add company signer
              </button>
            ) : null}
            {!canAddSigner ? (
              <p className="text-[0.8125rem] font-semibold text-(--tertiary)">
                Maximum reached
              </p>
            ) : null}
          </div>

          <div className="space-y-3 pt-3">
            <div className="space-y-1">
              <h2 className="text-lg font-extrabold text-(--fg)">
                Send a copy to{" "}
                <span className="text-sm font-normal text-(--secondary)">
                  (optional)
                </span>
              </h2>
              <p className="text-sm leading-6 text-(--secondary)">
                These people do not sign. They receive the finished document and
                its certificate once everyone has signed.
              </p>
            </div>

            {copyRecipients.length > 0 ? (
              <ol className="space-y-3">
                {copyRecipients.map((recipient, index) => {
                  const errors =
                    errorsByCopyRecipientId[recipient.localId] ?? {};

                  return (
                    <CopyRecipientCard
                      disabled={isSubmitting}
                      emailError={
                        showAllErrors || recipient.touched.email
                          ? errors.email
                          : undefined
                      }
                      index={index}
                      key={recipient.localId}
                      nameError={
                        showAllErrors || recipient.touched.name
                          ? errors.name
                          : undefined
                      }
                      onBlur={(field) =>
                        handleCopyRecipientBlur(recipient.localId, field)
                      }
                      onContactChoice={(saveToContacts) =>
                        handleCopyRecipientChange(recipient.localId, {
                          saveToContacts,
                        })
                      }
                      onPick={(suggestion) =>
                        handleCopyRecipientPick(recipient.localId, suggestion)
                      }
                      onChange={(field, value) =>
                        handleCopyRecipientChange(recipient.localId, {
                          [field]: value,
                        })
                      }
                      onRemove={() =>
                        handleRemoveCopyRecipient(recipient.localId)
                      }
                      recipient={recipient}
                    />
                  );
                })}
              </ol>
            ) : null}

            <div className="flex flex-wrap items-center gap-3">
              <button
                className="btn-quiet min-h-11 px-4.5"
                disabled={!canAddCopyRecipient || isSubmitting}
                onClick={handleAddCopyRecipient}
                type="button"
              >
                + Add a copy recipient
              </button>
              {!canAddCopyRecipient ? (
                <p className="text-[0.8125rem] font-semibold text-(--tertiary)">
                  Maximum reached
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-end">
            {/* The document is part of the draft and is not uploaded again,
                so Back goes to this draft's own page, where it can be
                continued or deleted, not to a blank upload form. */}
            <ShellButton href={`/envelopes/${envelopeId}`} variant="secondary">
              ← Back
            </ShellButton>
            <ShellButton
              disabled={!canContinue}
              loading={isSubmitting}
              onClick={handleContinue}
            >
              Next →
            </ShellButton>
          </div>
        </div>
      </section>
    </div>
  );
}
