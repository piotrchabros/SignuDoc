"use client";

import { DownloadIcon } from "lucide-react";
import Image from "next/image";
import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  PdfPageCanvas,
  type PdfPageRenderState,
} from "@/components/envelopes/pdf-page-canvas";
import { Brand } from "@/components/layout/brand";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
} from "@/components/layout/nav-items";
import { PublicLegalFooter } from "@/components/layout/public-legal-links";
import {
  beginDocumentPanGesture,
  clampDocumentZoomLevel,
  DEFAULT_DOCUMENT_ZOOM_LEVEL,
  DocumentZoomControls,
  endDocumentPanGesture,
  moveDocumentPanGesture,
  type DocumentPanGesture,
  DOCUMENT_ZOOM_STEP,
} from "@/components/shared/document-viewport";
import { FieldShell, ShellButton } from "@/components/shared/form-shell";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { SigningStateScreen } from "@/components/signing/signing-state-screen";
import {
  type SigningCurrentField,
  type SigningPayload,
  type SigningVisibleField,
} from "@/lib/schemas/signing";
import { type SigningSubmission } from "@/lib/schemas/field";
import { countAnswerableFields, isNumberEntry } from "@/lib/field-choices";
import { getInitials } from "@/lib/initials";
import { parseSignerLanguage, type SignerLanguage } from "@/lib/i18n/languages";
import { signerMessages } from "@/lib/i18n/signer-messages";
import { truncateToWholeCharacters } from "@/lib/text-truncate";
import { postToEmbedParent } from "./embed-parent-message";

const typedSignatureFont =
  '"Snell Roundhand", "Brush Script MT", "Segoe Script", cursive';

type SignatureEntry = {
  imageDataUrl?: string | null;
  inputMethod: "drawn" | "typed";
  value: string;
};

type SignatureModalState = {
  fieldId: string;
  mode: "drawn" | "typed";
  type: "initials" | "signature";
};

type ReusableSignatureEntries = Record<
  SignatureModalState["type"],
  SignatureEntry | null
>;

type PositionedSigningField = {
  height: string;
  left: string;
  top: string;
  width: string;
};

type PageMessages = ReturnType<typeof signerMessages<"signingPage">>;

/** What a signer sees once their decline is recorded. */
export function getDeclinedConfirmation(m: PageMessages) {
  return { description: m.declinedDescription, title: m.declinedTitle };
}

/** What an approver sees once their rejection is recorded. */
export function getRejectedConfirmation(m: PageMessages) {
  return { description: m.rejectedDescription, title: m.rejectedTitle };
}

/**
 * Server messages are English. In another language a known status gets
 * translated text; any other message is shown as the server wrote it.
 */
function describeServerError(
  language: SignerLanguage,
  m: PageMessages,
  status: number,
  message: string | undefined,
  fallback: string,
) {
  if (language === "en") {
    return message ?? fallback;
  }

  if (status === 429) {
    return m.tooManyAttempts;
  }

  if (status >= 500) {
    return fallback;
  }

  return message ?? fallback;
}

const compactFieldHeightThreshold = 0.045;
const compactFieldWidthThreshold = 0.12;

function getSignerInitials(name: string): string {
  return getInitials(name, { max: 4 });
}

function getFieldFrame(field: SigningCurrentField | SigningVisibleField) {
  return {
    height: `${field.height * 100}%`,
    left: `${field.x * 100}%`,
    top: `${field.y * 100}%`,
    width: `${field.width * 100}%`,
  } satisfies PositionedSigningField;
}

function shouldShowInlineFieldLabel(
  field: Pick<SigningCurrentField | SigningVisibleField, "height" | "width">,
) {
  return (
    field.width >= compactFieldWidthThreshold &&
    field.height >= compactFieldHeightThreshold
  );
}

function shouldShowInlineFieldValue(
  field: Pick<SigningCurrentField | SigningVisibleField, "height" | "width">,
) {
  return field.width >= 0.08 && field.height >= 0.03;
}

function getCanvasFieldLabel(
  field: Pick<SigningCurrentField | SigningVisibleField, "label" | "type">,
  m: PageMessages,
) {
  if (field.label?.trim()) {
    return field.label;
  }

  switch (field.type) {
    case "signature":
      return m.canvasSign;
    case "initials":
      return m.canvasInitial;
    case "date":
      return m.fieldDate;
    case "name":
      return m.fieldName;
    case "text":
      return m.canvasText;
    case "checkbox":
      return m.fieldCheckbox;
    case "number":
      return m.fieldNumber;
    case "dropdown":
      return m.canvasChoose;
    case "radio":
      return m.fieldOption;
    default:
      return m.fieldField;
  }
}

function getSignatureFieldType(
  field: Pick<SigningCurrentField, "type">,
): SignatureModalState["type"] | null {
  if (field.type === "initials" || field.type === "signature") {
    return field.type;
  }

  return null;
}

function getFieldLabel(
  field: Pick<SigningCurrentField, "label" | "type">,
  m: PageMessages,
): string {
  if (field.label?.trim()) {
    return field.label;
  }

  switch (field.type) {
    case "signature":
      return m.labelSignHere;
    case "initials":
      return m.labelInitialHere;
    case "date":
      return m.fieldDate;
    case "name":
      return m.fieldName;
    case "text":
      return m.labelEnterText;
    case "checkbox":
      return m.fieldCheckbox;
    case "number":
      return m.labelEnterNumber;
    case "dropdown":
      return m.labelChooseOne;
    case "radio":
      return m.fieldOption;
    default:
      return m.fieldField;
  }
}

/** The values the signer has entered so far, by field. */
type EnteredValues = {
  /** Checkboxes and radio buttons. */
  checkboxValues: Record<string, boolean>;
  signatureValues: Record<string, SignatureEntry>;
  /** Text, number and dropdown fields. */
  textValues: Record<string, string>;
};

/** The radio buttons that are answered together with this one. */
function getRadioGroup(
  field: SigningCurrentField,
  fields: readonly SigningCurrentField[],
) {
  return fields.filter(
    (other) =>
      other.type === "radio" &&
      (other.id === field.id ||
        (field.groupId !== undefined && other.groupId === field.groupId)),
  );
}

function withoutKey(record: Record<string, number>, key: string) {
  if (!(key in record)) {
    return record;
  }

  const next = { ...record };

  delete next[key];

  return next;
}

/** A number field holding something that is not a number. */
function hasInvalidNumber(
  field: SigningCurrentField,
  textValues: Record<string, string>,
) {
  const value = (textValues[field.id] ?? "").trim();

  return field.type === "number" && value.length > 0 && !isNumberEntry(value);
}

function getSummaryLabel(field: SigningCurrentField, m: PageMessages) {
  switch (field.type) {
    case "signature":
      return m.summarySignature;
    case "initials":
      return m.summaryInitials;
    case "date":
      return m.fieldDate;
    case "name":
      return m.fieldName;
    case "text":
      return m.summaryText;
    case "checkbox":
      return m.fieldCheckbox;
    case "number":
      return m.fieldNumber;
    case "dropdown":
      return m.summaryDropdown;
    case "radio":
      return m.summaryChoice;
    default:
      return m.fieldField;
  }
}

function isActionSummaryField(field: SigningCurrentField) {
  if (field.type === "signature" || field.type === "initials") {
    return true;
  }

  if (
    field.type === "text" ||
    field.type === "number" ||
    field.type === "dropdown"
  ) {
    return true;
  }

  if (field.type === "checkbox" || field.type === "radio") {
    return field.required;
  }

  return false;
}

function getCompletionValue(
  field: SigningCurrentField,
  fields: readonly SigningCurrentField[],
  {
    checkboxValues,
    localDateLabel,
    signatureValues,
    signerName,
    textValues,
  }: EnteredValues & { localDateLabel: string; signerName: string },
  m: PageMessages,
) {
  if (field.type === "signature" || field.type === "initials") {
    return signatureValues[field.id]?.value ?? m.valueTapToSign;
  }

  if (field.type === "name") {
    return signerName;
  }

  if (field.type === "text") {
    return textValues[field.id]?.trim() || m.labelEnterText;
  }

  if (field.type === "number") {
    return hasInvalidNumber(field, textValues)
      ? m.valueNotANumber
      : textValues[field.id]?.trim() || m.labelEnterNumber;
  }

  if (field.type === "dropdown") {
    return textValues[field.id]?.trim() || m.labelChooseOne;
  }

  if (field.type === "checkbox") {
    return checkboxValues[field.id] ? m.valueChecked : m.valueOptional;
  }

  if (field.type === "radio") {
    const chosen = getRadioGroup(field, fields).find(
      (button) => checkboxValues[button.id],
    );

    return chosen ? getFieldLabel(chosen, m) : m.labelChooseOne;
  }

  return localDateLabel;
}

function isFieldComplete(
  field: SigningCurrentField,
  fields: readonly SigningCurrentField[],
  { checkboxValues, signatureValues, textValues }: EnteredValues,
) {
  if (field.type === "signature" || field.type === "initials") {
    return Boolean(signatureValues[field.id]?.value);
  }

  if (field.type === "number" && hasInvalidNumber(field, textValues)) {
    return false;
  }

  if (
    field.type === "text" ||
    field.type === "number" ||
    field.type === "dropdown"
  ) {
    if (!field.required) {
      return true;
    }

    return (textValues[field.id] ?? "").trim().length > 0;
  }

  if (field.type === "checkbox") {
    if (!field.required) {
      return true;
    }

    return Boolean(checkboxValues[field.id]);
  }

  if (field.type === "radio") {
    if (!field.required) {
      return true;
    }

    // One chosen button answers for the whole group.
    return getRadioGroup(field, fields).some(
      (button) => checkboxValues[button.id],
    );
  }

  return true;
}

function getVisibleFieldValue(field: SigningVisibleField, m: PageMessages) {
  if (field.type === "checkbox" || field.type === "radio") {
    return field.checked ? m.valueChecked : m.valueUnchecked;
  }

  return field.value?.trim() || getFieldLabel(field, m);
}

function buildSigningSubmissionPayload(
  record: SigningPayload,
  { checkboxValues, signatureValues, textValues }: EnteredValues,
): SigningSubmission {
  const fields: SigningSubmission["fields"] = [];

  for (const field of record.currentSignerFields) {
    if (field.type === "signature" || field.type === "initials") {
      const entry = signatureValues[field.id];

      if (!entry) {
        continue;
      }

      if (entry.inputMethod === "drawn" && entry.imageDataUrl) {
        fields.push({
          fieldId: field.id,
          imageDataUrl: entry.imageDataUrl,
          inputMethod: "drawn",
          type: field.type,
        });
        continue;
      }

      fields.push({
        fieldId: field.id,
        inputMethod: "typed",
        type: field.type,
        value: entry.value,
      });
      continue;
    }

    if (
      field.type === "text" ||
      field.type === "number" ||
      field.type === "dropdown"
    ) {
      const value = textValues[field.id]?.trim();

      if (value) {
        fields.push({
          fieldId: field.id,
          type: field.type,
          value,
        });
      }

      continue;
    }

    if (field.type === "checkbox" || field.type === "radio") {
      fields.push({
        checked: Boolean(checkboxValues[field.id]),
        fieldId: field.id,
        type: field.type,
      });
    }
  }

  return {
    clientTimezoneOffsetMinutes: new Date().getTimezoneOffset(),
    fields,
  };
}

/** Why a signer came back from their signing provider without signing. */
export type ProviderSignatureProblem =
  "cancelled" | "expired" | "failed" | "name";

function describeProviderProblem(
  problem: ProviderSignatureProblem,
  providerName: string,
  m: PageMessages,
): string {
  switch (problem) {
    case "cancelled":
      return m.providerCancelled(providerName);
    case "expired":
      return m.providerExpired;
    case "name":
      return m.providerName(providerName);
    default:
      return m.providerFailed(providerName);
  }
}

export function SigningLiveShell({
  embedOrigin = null,
  record,
  signatureProblem = null,
}: {
  /** The site framing an embedded signing page, told when it is done. */
  embedOrigin?: string | null;
  record: SigningPayload;
  signatureProblem?: ProviderSignatureProblem | null;
}) {
  const language = parseSignerLanguage(record.language);
  const m = signerMessages("signingPage", language);
  const [hasDeclined, setHasDeclined] = useState(false);
  const [activePage, setActivePage] = useState(
    record.currentSignerFields[0]?.page ??
      record.visibleFields[0]?.page ??
      record.pages[0]?.pageNumber ??
      1,
  );
  const [checkboxValues, setCheckboxValues] = useState<Record<string, boolean>>(
    {},
  );
  const [consentedAt, setConsentedAt] = useState(record.consentedAt);
  const [isConsentChecked, setIsConsentChecked] = useState(false);
  const [isSavingConsent, setIsSavingConsent] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [declineError, setDeclineError] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState("");
  const [isDeclineDialogOpen, setIsDeclineDialogOpen] = useState(false);
  const [isDeclining, setIsDeclining] = useState(false);
  const [isFinishDialogOpen, setIsFinishDialogOpen] = useState(false);
  const [isDocumentPanning, setIsDocumentPanning] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Part 11 envelopes: the signer's email address and password, given again
  // for this signature, and their confirmation of what it means.
  const [reauthEmail, setReauthEmail] = useState("");
  const [reauthPassword, setReauthPassword] = useState("");
  const [isMeaningConfirmed, setIsMeaningConfirmed] = useState(false);
  const part11 = record.part11 ?? null;
  // Signed with a certificate in the signer's own name: Finish goes to the
  // signing provider, which signs, then sends the signer back.
  const providerSignature = record.providerSignature ?? null;
  // An approver reviews the document and approves or rejects it. They have
  // no fields, and Finish and Decline become Approve and Reject.
  const isApprover = record.signer.role === "approver";
  const isReauthReady =
    part11 === null ||
    (isMeaningConfirmed &&
      reauthEmail.trim().length > 0 &&
      reauthPassword.length > 0);
  const [pdfRenderState, setPdfRenderState] =
    useState<PdfPageRenderState>("loading");
  const [signatureValues, setSignatureValues] = useState<
    Record<string, SignatureEntry>
  >({});
  const [reusableSignatureEntries, setReusableSignatureEntries] =
    useState<ReusableSignatureEntries>({
      initials: null,
      signature: null,
    });
  const [signatureModal, setSignatureModal] =
    useState<SignatureModalState | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [textValues, setTextValues] = useState<Record<string, string>>({});
  // Text answers too long for their box on the finished document, with how
  // many characters would fit. Checked on the server as the signer types,
  // with the fonts the document is drawn with.
  const [tooLongAnswers, setTooLongAnswers] = useState<Record<string, number>>(
    {},
  );
  const checkedAnswersRef = useRef<Record<string, string>>({});
  const latestTextValuesRef = useRef(textValues);
  const [drawnSignatureVersion, setDrawnSignatureVersion] = useState(0);
  const [zoomLevel, setZoomLevel] = useState(DEFAULT_DOCUMENT_ZOOM_LEVEL);
  const [localDateLabel] = useState(() =>
    new Intl.DateTimeFormat(language === "pl" ? "pl-PL" : "en-US", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(new Date()),
  );
  const paperGridRef = useRef<HTMLDivElement | null>(null);
  const documentPanGestureRef = useRef<DocumentPanGesture | null>(null);

  const activePageRecord =
    record.pages.find((page) => page.pageNumber === activePage) ??
    record.pages[0];
  const pageCurrentFields = record.currentSignerFields.filter(
    (field) => field.page === activePage,
  );
  const pageVisibleFields = record.visibleFields.filter(
    (field) => field.page === activePage,
  );
  const enteredValues: EnteredValues = {
    checkboxValues,
    signatureValues,
    textValues,
  };
  // Nothing the signer enters is saved until Finish, so leaving or
  // reloading the page first would lose it. The browser asks before that
  // happens (issue #99). Finishing or declining leaves on purpose.
  const hasUnsubmittedEntries =
    !hasDeclined &&
    (Object.keys(signatureValues).length > 0 ||
      Object.values(textValues).some((value) => value.trim().length > 0) ||
      Object.values(checkboxValues).some(Boolean));
  const leavingOnPurposeRef = useRef(false);

  useEffect(() => {
    if (!hasUnsubmittedEntries) {
      return;
    }

    function warnBeforeLeaving(event: BeforeUnloadEvent) {
      if (leavingOnPurposeRef.current) {
        return;
      }

      event.preventDefault();
      // Older browsers ask only when this is set.
      event.returnValue = " ";
    }

    // Coming back to this page with the browser's Back button (after a
    // signing provider's redirect, say) restores it as it was left, so the
    // signer is asked again before a later reload.
    function askAgainOnReturn(event: PageTransitionEvent) {
      if (event.persisted) {
        leavingOnPurposeRef.current = false;
      }
    }

    window.addEventListener("beforeunload", warnBeforeLeaving);
    window.addEventListener("pageshow", askAgainOnReturn);

    return () => {
      window.removeEventListener("beforeunload", warnBeforeLeaving);
      window.removeEventListener("pageshow", askAgainOnReturn);
    };
  }, [hasUnsubmittedEntries]);
  // A group of radio buttons is one question: it is listed and counted once.
  const seenRadioGroups = new Set<string>();
  const actionSummaryFields = record.currentSignerFields.filter((field) => {
    if (!isActionSummaryField(field)) {
      return false;
    }

    if (field.type !== "radio" || field.groupId === undefined) {
      return true;
    }

    if (seenRadioGroups.has(field.groupId)) {
      return false;
    }

    seenRadioGroups.add(field.groupId);

    return true;
  });
  const remainingFields = countAnswerableFields(
    record.currentSignerFields,
    (field) =>
      field.required &&
      !isFieldComplete(field, record.currentSignerFields, enteredValues),
  );
  // An optional number field may be left empty, but not filled with
  // something that is not a number.
  const invalidNumberCount = record.currentSignerFields.filter((field) =>
    hasInvalidNumber(field, textValues),
  ).length;
  const tooLongFields = record.currentSignerFields.filter(
    (field) => field.type === "text" && tooLongAnswers[field.id] !== undefined,
  );
  const canFinish =
    remainingFields === 0 &&
    invalidNumberCount === 0 &&
    tooLongFields.length === 0;
  const isInvalidEntry = (field: SigningCurrentField) =>
    hasInvalidNumber(field, textValues) ||
    (field.type === "text" && tooLongAnswers[field.id] !== undefined);
  const requiredFieldCount = countAnswerableFields(
    record.currentSignerFields,
    (field) => field.required,
  );
  const completionPercent =
    requiredFieldCount === 0
      ? 100
      : Math.round(
          ((requiredFieldCount - remainingFields) / requiredFieldCount) * 100,
        );
  const isDocumentReady = pdfRenderState === "ready";

  useEffect(() => {
    latestTextValuesRef.current = textValues;

    const changed = record.currentSignerFields.filter(
      (field) =>
        field.type === "text" &&
        (textValues[field.id] ?? "").trim() !==
          (checkedAnswersRef.current[field.id] ?? ""),
    );

    if (changed.length === 0) {
      return;
    }

    // After a pause in typing, not on every key.
    const timer = window.setTimeout(() => {
      for (const field of changed) {
        const value = (textValues[field.id] ?? "").trim();

        checkedAnswersRef.current[field.id] = value;

        if (!value) {
          setTooLongAnswers((current) => withoutKey(current, field.id));
          continue;
        }

        const isStillCurrent = () =>
          (latestTextValuesRef.current[field.id] ?? "").trim() === value;
        // A check that could not be made leaves no warning, so it never
        // keeps Finish off: signing makes the same check when they finish.
        // The answer is checked again the next time it changes.
        const giveUp = () => {
          if (checkedAnswersRef.current[field.id] === value) {
            delete checkedAnswersRef.current[field.id];
          }

          if (isStillCurrent()) {
            setTooLongAnswers((current) => withoutKey(current, field.id));
          }
        };

        void fetch(record.fieldFitUrl, {
          body: JSON.stringify({ fieldId: field.id, value }),
          headers: { "content-type": "application/json" },
          method: "POST",
        })
          .then(async (response) => {
            const payload = (await response.json().catch(() => null)) as {
              fits?: boolean;
              maxCharacters?: number;
            } | null;

            if (!response.ok || !payload) {
              giveUp();
              return;
            }

            // An answer changed since is checked again on its own.
            if (!isStillCurrent()) {
              return;
            }

            const maxCharacters =
              payload.fits === false &&
              typeof payload.maxCharacters === "number"
                ? payload.maxCharacters
                : null;

            setTooLongAnswers((current) =>
              maxCharacters === null
                ? withoutKey(current, field.id)
                : { ...current, [field.id]: maxCharacters },
            );

            // Opened before the answer was found too long: back to the
            // page, where the box and the panel say what to shorten.
            if (maxCharacters !== null) {
              setIsFinishDialogOpen(false);
            }
          })
          .catch(giveUp);
      }
    }, 400);

    return () => window.clearTimeout(timer);
  }, [record.currentSignerFields, record.fieldFitUrl, textValues]);

  function applyZoomLevel(nextZoomLevel: number) {
    if (nextZoomLevel <= DEFAULT_DOCUMENT_ZOOM_LEVEL) {
      setIsDocumentPanning(false);
      documentPanGestureRef.current = null;
    }

    setZoomLevel(nextZoomLevel);
  }

  function handleSignatureFieldClick(field: SigningCurrentField) {
    const fieldType = getSignatureFieldType(field);

    if (!fieldType) {
      return;
    }

    const existingFieldEntry = signatureValues[field.id];
    const reusableEntry = reusableSignatureEntries[fieldType];

    setDrawnSignatureVersion(0);
    setSubmitError(null);

    if (!existingFieldEntry && reusableEntry) {
      setSignatureValues((current) => ({
        ...current,
        [field.id]: reusableEntry,
      }));
      return;
    }

    setSignatureModal({
      fieldId: field.id,
      mode:
        existingFieldEntry?.inputMethod ??
        reusableEntry?.inputMethod ??
        "typed",
      type: fieldType,
    });
  }

  async function handleFinishSigning() {
    if (!canFinish || isSubmitting || !isReauthReady) {
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const response = await fetch(
        isApprover && record.approveUrl
          ? record.approveUrl
          : (providerSignature?.startUrl ?? record.submitUrl),
        {
          body: JSON.stringify(
            isApprover
              ? {
                  clientTimezoneOffsetMinutes: new Date().getTimezoneOffset(),
                }
              : {
                  ...buildSigningSubmissionPayload(record, enteredValues),
                  ...(part11
                    ? {
                        reauthentication: {
                          email: reauthEmail,
                          meaningConfirmed: true,
                          password: reauthPassword,
                        },
                      }
                    : {}),
                },
          ),
          headers: {
            "content-type": "application/json",
          },
          method: "POST",
        },
      );
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        redirectPath?: string;
        redirectUrl?: string;
        state?: string;
      } | null;

      if (!response.ok) {
        if (payload?.state) {
          leavingOnPurposeRef.current = true;
          window.location.reload();
          return;
        }

        setSubmitError(
          describeServerError(
            language,
            m,
            response.status,
            payload?.error,
            m.defaultSubmitError,
          ),
        );
        setReauthPassword("");
        setIsSubmitting(false);
        return;
      }

      if (providerSignature && !isApprover) {
        if (!payload?.redirectUrl) {
          setSubmitError(m.defaultSubmitError);
          setIsSubmitting(false);
          return;
        }

        leavingOnPurposeRef.current = true;
        window.location.assign(payload.redirectUrl);
        return;
      }

      const fallbackRedirectPath = `${window.location.pathname.replace(/\/$/, "")}/done?title=${encodeURIComponent(record.envelopeTitle)}`;

      if (embedOrigin) {
        postToEmbedParent(embedOrigin, {
          envelopeId: record.envelopeId,
          signerId: record.signer.id,
          type: "signudoc:signed",
        });
      }

      leavingOnPurposeRef.current = true;
      window.location.assign(payload?.redirectPath ?? fallbackRedirectPath);
    } catch {
      setSubmitError(m.defaultSubmitError);
      setIsSubmitting(false);
    }
  }

  async function handleConsent() {
    setIsSavingConsent(true);
    setConsentError(null);

    try {
      const response = await fetch(record.consentUrl, {
        body: JSON.stringify({ disclosureVersion: record.disclosure.version }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      const payload = (await response.json().catch(() => null)) as {
        consentedAt?: number;
        error?: string;
      } | null;

      if (!response.ok || typeof payload?.consentedAt !== "number") {
        setConsentError(
          describeServerError(
            language,
            m,
            response.status,
            payload?.error,
            m.consentSaveError,
          ),
        );
        return;
      }

      setConsentedAt(payload.consentedAt);
    } catch {
      setConsentError(m.consentSaveError);
    } finally {
      setIsSavingConsent(false);
    }
  }

  async function handleDeclineSigning() {
    if (isDeclining) {
      return;
    }

    setIsDeclining(true);
    setDeclineError(null);

    try {
      const response = await fetch(record.declineUrl, {
        body: JSON.stringify({
          reason: declineReason,
        }),
        headers: {
          "content-type": "application/json",
        },
        method: "POST",
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        state?: string;
      } | null;

      if (!response.ok) {
        if (payload?.state) {
          leavingOnPurposeRef.current = true;
          window.location.reload();
          return;
        }

        setDeclineError(
          describeServerError(
            language,
            m,
            response.status,
            payload?.error,
            m.defaultDeclineError,
          ),
        );
        setIsDeclining(false);
        return;
      }

      if (embedOrigin) {
        postToEmbedParent(embedOrigin, {
          envelopeId: record.envelopeId,
          signerId: record.signer.id,
          type: "signudoc:declined",
        });
      }

      // Not a reload: a decline retires this link, so reloading would land
      // on "This link has expired" instead of saying the decline was
      // recorded (issue #55).
      setHasDeclined(true);
    } catch {
      setDeclineError(m.defaultDeclineError);
      setIsDeclining(false);
    }
  }

  function beginDocumentPan(event: ReactPointerEvent<HTMLDivElement>) {
    documentPanGestureRef.current = beginDocumentPanGesture({
      event,
      scrollContainer: paperGridRef.current,
      shouldIgnoreTarget: (target) =>
        Boolean(target.closest("[data-signing-field='true']")),
      zoomLevel,
    });
  }

  function handleDocumentPanMove(event: ReactPointerEvent<HTMLDivElement>) {
    moveDocumentPanGesture({
      event,
      gesture: documentPanGestureRef.current,
      onPanStart: () => setIsDocumentPanning(true),
      scrollContainer: paperGridRef.current,
    });
  }

  function endDocumentPan(event: ReactPointerEvent<HTMLDivElement>) {
    if (
      endDocumentPanGesture({
        event,
        gesture: documentPanGestureRef.current,
        onPanEnd: () => setIsDocumentPanning(false),
        scrollContainer: paperGridRef.current,
      })
    ) {
      documentPanGestureRef.current = null;
    }
  }

  if (hasDeclined) {
    const confirmation = isApprover
      ? getRejectedConfirmation(m)
      : getDeclinedConfirmation(m);

    return (
      <SigningStateScreen
        description={confirmation.description}
        focusHeading
        language={language}
        title={confirmation.title}
      />
    );
  }

  return (
    <div className="flex min-h-screen flex-col" lang={language}>
      <header className="sticky top-0 z-20 bg-[rgba(243,244,248,0.88)] backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[1320px] items-center justify-between gap-4 px-4 py-3 sm:px-6 sm:py-4">
          <div className="flex min-w-0 items-center gap-5">
            <Brand href="/" />
            <div className="hidden min-w-0 border-l border-(--border-strong) pl-5 sm:block">
              <p className="truncate text-sm font-bold text-(--fg)">
                {record.envelopeTitle}
              </p>
              <p className="mt-0.5 truncate text-[0.8125rem] text-(--tertiary)">
                {m.fromSender(record.senderName)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <a
              className="btn-quiet min-h-11 px-3 sm:px-4"
              download="document.pdf"
              href={`${record.documentUrl}?download=1`}
            >
              <DownloadIcon aria-hidden="true" className="size-4" />
              <span className="sr-only sm:not-sr-only">{m.downloadPdf}</span>
            </a>
            <ShellButton
              className="min-h-11 px-4"
              disabled={isSubmitting || isDeclining}
              onClick={() => {
                setDeclineError(null);
                setIsDeclineDialogOpen(true);
              }}
              variant="secondary"
            >
              {isApprover ? m.reject : m.decline}
            </ShellButton>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col gap-5 px-4 pb-8 pt-1 sm:px-6">
        {isApprover ? (
          <div className="notice notice-accent" role="status">
            {m.approverNotice(record.senderName, record.envelopeTitle)}
          </div>
        ) : null}
        {signatureProblem && providerSignature ? (
          <div className="notice notice-danger" role="alert">
            {describeProviderProblem(
              signatureProblem,
              providerSignature.providerName,
              m,
            )}
          </div>
        ) : null}
        <section className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex min-w-0 flex-col gap-4">
            <div className="panel rounded-[1.25rem] px-4 py-3">
              <div className="flex flex-col gap-3 xl:grid xl:grid-cols-[1fr_auto_1fr] xl:items-center">
                <div className="flex justify-center xl:justify-start">
                  <DocumentZoomControls
                    labels={{
                      fit: m.zoomFit,
                      zoomIn: m.zoomIn,
                      zoomOut: m.zoomOut,
                    }}
                    onDecrease={() =>
                      applyZoomLevel(
                        clampDocumentZoomLevel(zoomLevel - DOCUMENT_ZOOM_STEP),
                      )
                    }
                    onIncrease={() =>
                      applyZoomLevel(
                        clampDocumentZoomLevel(zoomLevel + DOCUMENT_ZOOM_STEP),
                      )
                    }
                    onReset={() => applyZoomLevel(DEFAULT_DOCUMENT_ZOOM_LEVEL)}
                    zoomLevel={zoomLevel}
                  />
                </div>

                <div className="flex items-center justify-center gap-3">
                  <button
                    aria-label={m.previousPage}
                    className="btn-quiet size-10 px-0"
                    disabled={activePage === 1}
                    onClick={() =>
                      setActivePage((page) => Math.max(1, page - 1))
                    }
                    type="button"
                  >
                    <ChevronLeftIcon className="size-4" />
                  </button>
                  <div className="min-w-[7.5rem] text-center">
                    <p className="sr-only">{m.documentPage}</p>
                    <p className="text-sm font-bold text-(--fg)">
                      {m.pageOf(activePage, record.pageCount)}
                    </p>
                  </div>
                  <button
                    aria-label={m.nextPage}
                    className="btn-quiet size-10 px-0"
                    disabled={activePage === record.pageCount}
                    onClick={() =>
                      setActivePage((page) =>
                        Math.min(record.pageCount, page + 1),
                      )
                    }
                    type="button"
                  >
                    <ChevronRightIcon className="size-4" />
                  </button>
                </div>

                <div className="flex justify-center xl:justify-end">
                  <SigningToolbarStatus
                    hasLockedFields={pageVisibleFields.length > 0}
                    pageHasNoFields={
                      isDocumentReady &&
                      pageCurrentFields.length === 0 &&
                      pageVisibleFields.length === 0
                    }
                    m={m}
                    remainingFields={remainingFields}
                  />
                </div>
              </div>
            </div>

            <div className="panel overflow-hidden rounded-[1.25rem]">
              <div
                className={`relative overflow-auto p-3 sm:p-6 ${
                  zoomLevel > DEFAULT_DOCUMENT_ZOOM_LEVEL
                    ? isDocumentPanning
                      ? "cursor-grabbing"
                      : "cursor-grab"
                    : ""
                }`}
                data-paper-grid
                onPointerCancel={endDocumentPan}
                onPointerDown={beginDocumentPan}
                onPointerMove={handleDocumentPanMove}
                onPointerUp={endDocumentPan}
                ref={paperGridRef}
              >
                <div
                  className={`mx-auto ${
                    zoomLevel > DEFAULT_DOCUMENT_ZOOM_LEVEL
                      ? "w-full"
                      : "flex justify-center"
                  }`}
                >
                  <div
                    className="relative overflow-hidden rounded-md bg-white shadow-[0_1px_2px_rgba(28,29,43,0.08),0_12px_32px_rgba(28,29,43,0.12)]"
                    style={{
                      width: `${zoomLevel * 100}%`,
                    }}
                  >
                    <div
                      className="relative overflow-hidden"
                      data-field-viewport
                      style={{
                        aspectRatio: `${activePageRecord?.widthPt ?? 8.5} / ${activePageRecord?.heightPt ?? 11}`,
                      }}
                    >
                      <PdfPageCanvas
                        documentUrl={record.documentUrl}
                        onRenderStateChange={setPdfRenderState}
                        pageNumber={activePage}
                      />

                      {isDocumentReady
                        ? pageVisibleFields.map((field) => (
                            <VisibleFieldStamp
                              field={field}
                              key={field.id}
                              m={m}
                            />
                          ))
                        : null}

                      {isDocumentReady
                        ? pageCurrentFields.map((field) => (
                            <CurrentSignerField
                              checkboxValue={Boolean(checkboxValues[field.id])}
                              field={field}
                              key={field.id}
                              localDateLabel={localDateLabel}
                              m={m}
                              isInvalid={isInvalidEntry(field)}
                              tooLongMessage={
                                tooLongAnswers[field.id] !== undefined
                                  ? m.tooLongAnswer(tooLongAnswers[field.id]!)
                                  : null
                              }
                              signerName={record.signer.name}
                              onCheckboxChange={(checked) => {
                                setSubmitError(null);
                                setCheckboxValues((current) => {
                                  const next = {
                                    ...current,
                                    [field.id]: checked,
                                  };

                                  // Choosing one radio button lets go of
                                  // the others in its group.
                                  if (field.type === "radio" && checked) {
                                    for (const button of getRadioGroup(
                                      field,
                                      record.currentSignerFields,
                                    )) {
                                      if (button.id !== field.id) {
                                        next[button.id] = false;
                                      }
                                    }
                                  }

                                  return next;
                                });
                              }}
                              onSignatureClick={() =>
                                handleSignatureFieldClick(field)
                              }
                              onTextChange={(value) => {
                                setSubmitError(null);
                                setTextValues((current) => ({
                                  ...current,
                                  [field.id]: value,
                                }));
                              }}
                              signatureEntry={signatureValues[field.id]}
                              textValue={textValues[field.id] ?? ""}
                            />
                          ))
                        : null}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <aside className="min-w-0 space-y-4 xl:sticky xl:top-[5.25rem] xl:self-start">
            <section className="panel rounded-[1.25rem] p-5">
              <p className="section-eyebrow">
                {isApprover ? m.eyebrowApprover : m.eyebrowSigner}
              </p>
              <div className="mt-3 flex items-center gap-3">
                <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-(--accent-soft) text-[0.9375rem] font-bold text-(--accent-ink)">
                  {getSignerInitials(record.signer.name)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[0.9375rem] font-bold text-(--fg)">
                    {record.signer.name}
                  </p>
                  <p className="truncate text-sm text-(--secondary)">
                    {record.signer.email}
                  </p>
                  {record.signer.kind === "representative" &&
                  record.signer.organizationName ? (
                    <p className="text-[0.8125rem] leading-5 text-(--secondary)">
                      {m.signingAs(
                        record.signer.name,
                        record.signer.organizationRole ?? null,
                        record.signer.organizationName,
                      )}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="well mt-5 p-4" hidden={isApprover}>
                <p className="section-eyebrow">{m.readyToFinish}</p>
                <p className="mt-1.5 text-[0.9375rem] font-bold text-(--fg)">
                  {remainingFields === 0
                    ? m.allRequiredComplete
                    : m.requiredRemaining(remainingFields)}
                </p>
                {invalidNumberCount > 0 ? (
                  <p
                    className="mt-1.5 text-[0.8125rem] font-semibold leading-5 text-(--danger)"
                    role="alert"
                  >
                    {m.invalidNumberPanel} {m.numberEntryMessage}
                  </p>
                ) : null}
                {tooLongFields.map((field) => (
                  <p
                    className="mt-1.5 text-[0.8125rem] font-semibold leading-5 text-(--danger)"
                    key={field.id}
                    role="alert"
                  >
                    {m.tooLongAnswerPanel(
                      field.page,
                      tooLongAnswers[field.id]!,
                    )}
                  </p>
                ))}
                <div
                  aria-hidden="true"
                  className="mt-3 h-2 overflow-hidden rounded-full bg-(--surface-strong)"
                >
                  <div
                    className={`h-full rounded-full transition-[width] duration-300 ${
                      remainingFields === 0 ? "bg-(--success)" : "bg-(--accent)"
                    }`}
                    style={{ width: `${completionPercent}%` }}
                  />
                </div>
                <p className="mt-3 text-[0.8125rem] leading-5 text-(--secondary)">
                  {m.lockedValuesNote}
                </p>
              </div>

              <div className="mt-4">
                <ShellButton
                  className="w-full"
                  disabled={!canFinish || isDeclining || isSubmitting}
                  onClick={() => {
                    setSubmitError(null);
                    setIsFinishDialogOpen(true);
                  }}
                >
                  {isApprover ? m.approve : m.finish}
                </ShellButton>
              </div>
            </section>

            <section
              className="panel rounded-[1.25rem] p-5"
              hidden={isApprover}
            >
              <div className="flex items-center justify-between gap-3">
                <p className="section-eyebrow">{m.assignedFields}</p>
                <span className="pill pill-neutral">
                  {actionSummaryFields.length}
                </span>
              </div>
              <div className="mt-3 space-y-2">
                {actionSummaryFields.map((field) => (
                  <FieldStatusRow
                    isComplete={isFieldComplete(
                      field,
                      record.currentSignerFields,
                      enteredValues,
                    )}
                    isInvalid={isInvalidEntry(field)}
                    key={field.id}
                    label={m.summaryRowLabel(
                      getSummaryLabel(field, m),
                      field.page,
                    )}
                    m={m}
                    value={getCompletionValue(
                      field,
                      record.currentSignerFields,
                      {
                        ...enteredValues,
                        localDateLabel,
                        signerName: record.signer.name,
                      },
                      m,
                    )}
                  />
                ))}
              </div>
            </section>
          </aside>
        </section>
      </main>

      <PublicLegalFooter language={language} />

      {signatureModal ? (
        <SignatureModal
          existingEntry={
            signatureValues[signatureModal.fieldId] ??
            reusableSignatureEntries[signatureModal.type] ??
            undefined
          }
          drawnSignatureVersion={drawnSignatureVersion}
          fieldType={signatureModal.type}
          m={m}
          onApply={(entry) => {
            setReusableSignatureEntries((current) => ({
              ...current,
              [signatureModal.type]: entry,
            }));
            setSignatureValues((current) => ({
              ...current,
              [signatureModal.fieldId]: entry,
            }));
            setSubmitError(null);
            setSignatureModal(null);
          }}
          onClearDrawnSignature={() =>
            setDrawnSignatureVersion((current) => current + 1)
          }
          onClose={() => setSignatureModal(null)}
          onModeChange={(mode) =>
            setSignatureModal((current) =>
              current
                ? {
                    ...current,
                    mode,
                  }
                : null,
            )
          }
          signatureMode={signatureModal.mode}
          signerName={record.signer.name}
        />
      ) : null}

      {isFinishDialogOpen ? (
        <DialogFrame
          description={
            isApprover
              ? m.finishDescriptionApprover(
                  record.envelopeTitle,
                  record.senderName,
                )
              : m.finishDescriptionSigner(
                  record.envelopeTitle,
                  record.senderName,
                )
          }
          title={isApprover ? m.finishTitleApprover : m.finishTitleSigner}
          onClose={() => {
            if (isSubmitting) {
              return;
            }

            setIsFinishDialogOpen(false);
            setSubmitError(null);
          }}
        >
          {isApprover ? (
            <p className="text-sm leading-6 text-(--secondary)">
              {m.finishApproverBody}
            </p>
          ) : providerSignature ? (
            <div className="grid gap-3 text-sm leading-6 text-(--secondary)">
              <p>
                {providerSignature.level === "qualified"
                  ? m.providerIntroQualified
                  : m.providerIntroAdvanced}
              </p>
              <p>{m.providerNext(providerSignature.providerName)}</p>
            </div>
          ) : (
            <p className="text-sm leading-6 text-(--secondary)">
              {m.finishSignerBody}
            </p>
          )}
          {part11 ? (
            <div className="grid gap-4">
              <div className="well rounded-xl px-3.5 py-3">
                <p className="text-xs font-semibold text-(--tertiary)">
                  {m.part11MeaningHeading}
                </p>
                <p className="mt-0.5 text-sm font-semibold text-(--fg)">
                  {part11.meaningLabel}: {part11.meaningStatement}
                </p>
              </div>
              <label className="flex items-start gap-3 text-sm leading-6 text-(--secondary)">
                <Checkbox
                  aria-label={m.part11ConfirmAria}
                  checked={isMeaningConfirmed}
                  className="mt-1"
                  disabled={isSubmitting}
                  onCheckedChange={(checked) =>
                    setIsMeaningConfirmed(checked === true)
                  }
                />
                <span>{m.part11ConfirmText}</span>
              </label>
              <p className="text-sm leading-6 text-(--secondary)">
                {m.part11Reauth}
              </p>
              <FieldShell
                autoComplete="username"
                disabled={isSubmitting}
                label={m.emailAddress}
                name="reauth-email"
                onChange={(event) => setReauthEmail(event.target.value)}
                readOnly={false}
                type="email"
                value={reauthEmail}
              />
              <FieldShell
                autoComplete="current-password"
                disabled={isSubmitting}
                label={m.password}
                name="reauth-password"
                onChange={(event) => setReauthPassword(event.target.value)}
                readOnly={false}
                type="password"
                value={reauthPassword}
              />
            </div>
          ) : null}
          {submitError ? (
            <div className="notice notice-danger" role="alert">
              {submitError}
            </div>
          ) : null}
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <ShellButton
              disabled={isDeclining || isSubmitting}
              onClick={() => {
                setIsFinishDialogOpen(false);
                setSubmitError(null);
              }}
              variant="secondary"
            >
              {m.back}
            </ShellButton>
            <ShellButton
              disabled={!isReauthReady}
              loading={isSubmitting}
              onClick={handleFinishSigning}
            >
              {isApprover
                ? isSubmitting
                  ? m.approving
                  : m.approve
                : providerSignature
                  ? isSubmitting
                    ? m.preparing
                    : m.continueToProvider(providerSignature.providerName)
                  : isSubmitting
                    ? m.finishing
                    : m.finishSigning}
            </ShellButton>
          </div>
        </DialogFrame>
      ) : null}

      {consentedAt === null && !isDeclineDialogOpen ? (
        <DialogFrame
          description={
            isApprover
              ? m.consentDescriptionApprover(
                  record.senderName,
                  record.envelopeTitle,
                )
              : m.consentDescriptionSigner(
                  record.senderName,
                  record.envelopeTitle,
                )
          }
          onClose={() => undefined}
          title={isApprover ? m.consentTitleApprover : m.consentTitleSigner}
        >
          <div className="well max-h-[45vh] space-y-4 overflow-y-auto px-4 py-4 text-sm leading-6 text-(--secondary) sm:px-5">
            {record.disclosure.sections.map((section, index) => (
              <section key={`${index}-${section.heading}`}>
                {section.heading ? (
                  <h3 className="font-bold text-(--fg)">{section.heading}</h3>
                ) : null}
                <p
                  className={
                    section.heading
                      ? "mt-1 whitespace-pre-line"
                      : "whitespace-pre-line"
                  }
                >
                  {section.text}
                </p>
              </section>
            ))}
          </div>
          <label className="flex items-start gap-3 text-sm leading-6 text-(--fg)">
            <Checkbox
              aria-label={m.consentAria}
              checked={isConsentChecked}
              className="mt-1"
              disabled={isSavingConsent}
              onCheckedChange={(checked) =>
                setIsConsentChecked(checked === true)
              }
            />
            <span>{record.disclosure.statement}</span>
          </label>
          {consentError ? (
            <div className="notice notice-danger" role="alert">
              {consentError}
            </div>
          ) : null}
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <ShellButton
              disabled={isSavingConsent}
              onClick={() => {
                setDeclineError(null);
                setIsDeclineDialogOpen(true);
              }}
              variant="secondary"
            >
              {isApprover ? m.reject : m.decline}
            </ShellButton>
            <ShellButton
              disabled={!isConsentChecked}
              loading={isSavingConsent}
              onClick={handleConsent}
            >
              {m.agreeAndContinue}
            </ShellButton>
          </div>
        </DialogFrame>
      ) : null}

      {isDeclineDialogOpen ? (
        <DialogFrame
          description={
            isApprover
              ? m.declineDescriptionApprover(record.senderName)
              : m.declineDescriptionSigner(record.senderName)
          }
          title={isApprover ? m.declineTitleApprover : m.declineTitleSigner}
          onClose={() => {
            if (isDeclining) {
              return;
            }

            setDeclineError(null);
            setIsDeclineDialogOpen(false);
          }}
        >
          <label className="grid gap-1.5">
            <span className="text-[0.8125rem] font-semibold text-(--secondary)">
              {m.declineReason}
            </span>
            <Textarea
              autoFocus
              className="min-h-28"
              id="signing-decline-reason"
              name="signing-decline-reason"
              onChange={(event) => setDeclineReason(event.target.value)}
              placeholder={m.declineReasonPlaceholder}
              value={declineReason}
            />
          </label>
          {declineError ? (
            <div className="notice notice-danger" role="alert">
              {declineError}
            </div>
          ) : null}
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <ShellButton
              disabled={isDeclining}
              onClick={() => {
                setDeclineError(null);
                setIsDeclineDialogOpen(false);
              }}
              variant="secondary"
            >
              {m.cancel}
            </ShellButton>
            <ShellButton
              loading={isDeclining}
              onClick={handleDeclineSigning}
              variant="danger"
            >
              {isApprover
                ? isDeclining
                  ? m.rejecting
                  : m.reject
                : isDeclining
                  ? m.declining
                  : m.declineToSign}
            </ShellButton>
          </div>
        </DialogFrame>
      ) : null}
    </div>
  );
}

function SigningToolbarStatus({
  hasLockedFields,
  m,
  pageHasNoFields,
  remainingFields,
}: {
  hasLockedFields: boolean;
  m: PageMessages;
  pageHasNoFields: boolean;
  remainingFields: number;
}) {
  return (
    <div className="inline-flex min-h-10 items-center gap-2.5 rounded-full bg-(--surface) py-1.5 pl-2.5 pr-4">
      <span
        aria-hidden="true"
        className={`inline-flex size-6 items-center justify-center rounded-full ${
          remainingFields === 0
            ? "bg-(--success-soft) text-(--success)"
            : "bg-(--accent) text-white"
        }`}
      >
        {remainingFields === 0 ? (
          <svg
            aria-hidden="true"
            className="size-3.5"
            fill="none"
            viewBox="0 0 16 16"
          >
            <path
              d="M3.5 8.5 6.5 11.5 12.5 4.5"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
            />
          </svg>
        ) : (
          <span className="text-[11px] font-bold leading-none">
            {remainingFields}
          </span>
        )}
      </span>
      <div className="min-w-0">
        <p className="text-[0.8125rem] font-bold leading-tight text-(--fg)">
          {remainingFields === 0
            ? m.toolbarReady
            : m.toolbarRemaining(remainingFields)}
        </p>
        <p className="text-xs leading-tight text-(--tertiary)">
          {pageHasNoFields
            ? m.toolbarNoFields
            : hasLockedFields
              ? m.toolbarLocked
              : m.toolbarSignerView}
        </p>
      </div>
    </div>
  );
}

function CurrentSignerField({
  checkboxValue,
  field,
  isInvalid,
  localDateLabel,
  m,
  onCheckboxChange,
  onSignatureClick,
  onTextChange,
  signatureEntry,
  signerName,
  textValue,
  tooLongMessage = null,
}: {
  checkboxValue: boolean;
  field: SigningCurrentField;
  /** True for a number field holding something that is not a number. */
  isInvalid: boolean;
  localDateLabel: string;
  m: PageMessages;
  onCheckboxChange: (checked: boolean) => void;
  onSignatureClick: () => void;
  onTextChange: (value: string) => void;
  signatureEntry?: SignatureEntry;
  /** What a name field shows: the name the sender gave this signer. */
  signerName: string;
  textValue: string;
  /** Set when a text answer is too long for its box on the document. */
  tooLongMessage?: string | null;
}) {
  const frame = getFieldFrame(field);
  const showInlineLabel = shouldShowInlineFieldLabel(field);
  const showInlineValue = shouldShowInlineFieldValue(field);

  if (field.type === "signature" || field.type === "initials") {
    return (
      <button
        aria-label={getSummaryLabel(field, m)}
        className={`absolute z-2 overflow-hidden rounded-[0.375rem] border-2 border-(--accent) text-(--accent-ink) transition ${
          signatureEntry?.value
            ? "bg-[rgb(var(--accent-rgb)/0.10)]"
            : "bg-[rgb(var(--accent-rgb)/0.07)] hover:bg-[rgb(var(--accent-rgb)/0.16)]"
        }`}
        data-signing-field="true"
        onClick={onSignatureClick}
        style={frame}
        type="button"
      >
        <span className="pointer-events-none flex h-full w-full items-center justify-center overflow-hidden px-1 text-center">
          {signatureEntry?.inputMethod === "drawn" &&
          signatureEntry.imageDataUrl ? (
            <span className="relative block h-full w-full">
              <Image
                alt={
                  field.type === "initials"
                    ? m.previewInitials
                    : m.previewSignature
                }
                className="object-contain p-1"
                fill
                src={signatureEntry.imageDataUrl}
                unoptimized
              />
            </span>
          ) : signatureEntry?.value && showInlineValue ? (
            <span
              className="block max-w-full truncate px-1 text-sm"
              style={{
                fontFamily:
                  signatureEntry.inputMethod === "typed"
                    ? typedSignatureFont
                    : undefined,
                fontSize:
                  signatureEntry.inputMethod === "typed"
                    ? "1.05rem"
                    : undefined,
              }}
            >
              {signatureEntry.value}
            </span>
          ) : showInlineLabel ? (
            <span className="block max-w-full truncate px-1 text-xs font-bold">
              {getCanvasFieldLabel(field, m)}
            </span>
          ) : null}
        </span>
      </button>
    );
  }

  // Filled in for the signer: the day they sign, or their name.
  if (field.type === "date" || field.type === "name") {
    return (
      <div
        className="absolute z-2 overflow-hidden rounded-[0.375rem] border border-(--border-strong) bg-white/92 text-sm text-(--fg)"
        data-signing-field="true"
        style={frame}
      >
        {showInlineValue ? (
          <p className="flex h-full items-center truncate px-2 text-[12px] font-semibold">
            {field.type === "date" ? localDateLabel : signerName}
          </p>
        ) : null}
      </div>
    );
  }

  if (field.type === "text") {
    return (
      <div
        className={`absolute z-2 overflow-hidden rounded-[0.375rem] border-2 focus-within:bg-white ${
          tooLongMessage
            ? "border-(--danger) bg-(--danger-soft)"
            : "border-(--accent) bg-[rgb(var(--accent-rgb)/0.07)]"
        }`}
        data-signing-field="true"
        style={frame}
        title={tooLongMessage ?? undefined}
      >
        <input
          aria-invalid={tooLongMessage ? true : undefined}
          aria-label={getFieldLabel(field, m)}
          className="h-full w-full border-none bg-transparent px-2 text-sm text-(--fg) outline-none placeholder:text-(--placeholder)"
          id={`signing-field-${field.id}`}
          name={`signing-field-${field.id}`}
          onChange={(event) => onTextChange(event.target.value)}
          placeholder={showInlineLabel ? getFieldLabel(field, m) : ""}
          value={textValue}
        />
      </div>
    );
  }

  if (field.type === "number") {
    return (
      <div
        className={`absolute z-2 overflow-hidden rounded-[0.375rem] border-2 focus-within:bg-white ${
          isInvalid
            ? "border-(--danger) bg-(--danger-soft)"
            : "border-(--accent) bg-[rgb(var(--accent-rgb)/0.07)]"
        }`}
        data-signing-field="true"
        style={frame}
        title={isInvalid ? m.numberEntryMessage : undefined}
      >
        <input
          aria-invalid={isInvalid ? true : undefined}
          aria-label={getFieldLabel(field, m)}
          autoComplete="off"
          className="h-full w-full border-none bg-transparent px-2 text-sm text-(--fg) outline-none placeholder:text-(--placeholder)"
          id={`signing-field-${field.id}`}
          inputMode="decimal"
          name={`signing-field-${field.id}`}
          onChange={(event) => onTextChange(event.target.value)}
          placeholder={showInlineLabel ? m.fieldNumber : ""}
          value={textValue}
        />
      </div>
    );
  }

  if (field.type === "dropdown") {
    return (
      <div
        className="absolute z-2 overflow-hidden rounded-[0.375rem] border-2 border-(--accent) bg-[rgb(var(--accent-rgb)/0.07)] focus-within:bg-white"
        data-signing-field="true"
        style={frame}
      >
        <select
          aria-label={getFieldLabel(field, m)}
          className={`h-full w-full cursor-pointer border-none bg-transparent bg-size-[0.75rem] bg-position-[right_0.25rem_center] pr-5 pl-1.5 text-sm outline-none ${
            textValue ? "text-(--fg)" : "text-(--secondary)"
          }`}
          id={`signing-field-${field.id}`}
          name={`signing-field-${field.id}`}
          onChange={(event) => onTextChange(event.target.value)}
          value={textValue}
        >
          <option value="">
            {field.required ? m.labelChooseOne : m.dropdownNoAnswer}
          </option>
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (field.type === "radio") {
    return (
      <button
        aria-checked={checkboxValue}
        aria-label={getFieldLabel(field, m)}
        className={`absolute z-2 flex items-center justify-center rounded-full border-2 border-(--accent) text-(--accent-ink) transition ${
          checkboxValue
            ? "bg-[rgb(var(--accent-rgb)/0.14)]"
            : "bg-white hover:bg-[rgb(var(--accent-rgb)/0.10)]"
        }`}
        data-signing-field="true"
        // An answer that is needed can be changed but not taken back; one
        // that is optional can be cleared by choosing it again.
        onClick={() => onCheckboxChange(field.required ? true : !checkboxValue)}
        role="radio"
        style={frame}
        type="button"
      >
        {checkboxValue ? (
          <span
            aria-hidden="true"
            className="block size-[52%] max-h-3 max-w-3 rounded-full bg-current"
          />
        ) : null}
      </button>
    );
  }

  return (
    <button
      aria-label={getFieldLabel(field, m)}
      aria-pressed={checkboxValue}
      className={`absolute z-2 flex items-center justify-center rounded-[0.25rem] border-2 border-(--accent) text-(--accent-ink) transition ${
        checkboxValue
          ? "bg-[rgb(var(--accent-rgb)/0.14)]"
          : "bg-white hover:bg-[rgb(var(--accent-rgb)/0.10)]"
      }`}
      data-signing-field="true"
      onClick={() => onCheckboxChange(!checkboxValue)}
      style={frame}
      type="button"
    >
      {checkboxValue ? (
        <svg
          aria-hidden="true"
          className="h-[68%] w-[68%] max-h-4 max-w-4 text-current"
          fill="none"
          viewBox="0 0 16 16"
        >
          <path
            d="M3.5 8.5 6.5 11.5 12.5 4.5"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
          />
        </svg>
      ) : null}
    </button>
  );
}

function VisibleFieldStamp({
  field,
  m,
}: {
  field: SigningVisibleField;
  m: PageMessages;
}) {
  const frame = getFieldFrame(field);
  const showInlineLabel = shouldShowInlineFieldLabel(field);
  const showInlineValue = shouldShowInlineFieldValue(field);

  if (field.type === "radio") {
    return (
      <div
        className="pointer-events-none absolute z-1 flex items-center justify-center rounded-full border border-(--border-strong) bg-[rgba(28,29,43,0.03)]"
        data-signing-field="true"
        style={frame}
      >
        {field.checked ? (
          <span
            aria-hidden="true"
            className="block size-[52%] max-h-3 max-w-3 rounded-full bg-(--secondary)"
          />
        ) : null}
      </div>
    );
  }

  if (field.type === "checkbox") {
    return (
      <div
        className="pointer-events-none absolute z-1 flex items-center justify-center rounded-[0.25rem] border border-(--border-strong) bg-[rgba(28,29,43,0.03)]"
        data-signing-field="true"
        style={frame}
      >
        {field.checked ? (
          <svg
            aria-hidden="true"
            className="h-[68%] w-[68%] max-h-4 max-w-4 text-(--secondary)"
            fill="none"
            viewBox="0 0 16 16"
          >
            <path
              d="M3.5 8.5 6.5 11.5 12.5 4.5"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
            />
          </svg>
        ) : null}
      </div>
    );
  }

  if (
    (field.type === "signature" || field.type === "initials") &&
    field.imageDataUrl
  ) {
    return (
      <div
        className="pointer-events-none absolute z-1 overflow-hidden rounded-[0.375rem] border border-(--border-strong) bg-[rgba(28,29,43,0.03)]"
        data-signing-field="true"
        style={frame}
      >
        <Image
          alt={m.completedStampAlt(field.signerName, field.type === "initials")}
          className="object-contain"
          fill
          src={field.imageDataUrl}
          unoptimized
        />
      </div>
    );
  }

  return (
    <div
      className="pointer-events-none absolute z-1 overflow-hidden rounded-[0.375rem] border border-(--border-strong) bg-[rgba(28,29,43,0.03)] text-(--secondary)"
      data-signing-field="true"
      style={frame}
    >
      <div className="flex h-full w-full items-center overflow-hidden px-1">
        {showInlineValue ? (
          <p
            className={`truncate ${
              showInlineLabel ? "text-[12px]" : "w-full text-center text-[11px]"
            } font-medium`}
            style={{
              fontFamily:
                field.inputMethod === "typed" &&
                (field.type === "signature" || field.type === "initials")
                  ? typedSignatureFont
                  : undefined,
              fontSize:
                field.inputMethod === "typed" &&
                (field.type === "signature" || field.type === "initials")
                  ? "1rem"
                  : undefined,
            }}
          >
            {getVisibleFieldValue(field, m)}
          </p>
        ) : showInlineLabel ? (
          <p className="w-full truncate text-center text-[11px] font-semibold text-(--tertiary)">
            {getCanvasFieldLabel(field, m)}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function SignatureModal({
  existingEntry,
  drawnSignatureVersion,
  fieldType,
  m,
  onApply,
  onClearDrawnSignature,
  onClose,
  onModeChange,
  signatureMode,
  signerName,
}: {
  existingEntry?: SignatureEntry;
  drawnSignatureVersion: number;
  fieldType: "initials" | "signature";
  m: PageMessages;
  onApply: (entry: SignatureEntry) => void;
  onClearDrawnSignature: () => void;
  onClose: () => void;
  onModeChange: (mode: "drawn" | "typed") => void;
  signatureMode: "drawn" | "typed";
  signerName: string;
}) {
  const [drawnSignatureDataUrl, setDrawnSignatureDataUrl] = useState<
    string | null
  >(
    existingEntry?.inputMethod === "drawn"
      ? (existingEntry.imageDataUrl ?? null)
      : null,
  );
  const [typedSignatureValue, setTypedSignatureValue] = useState(() => {
    if (existingEntry?.inputMethod === "typed" && existingEntry.value.trim()) {
      return existingEntry.value;
    }

    // The same whole-character cut as typing, so applying the default
    // submits what editing it would.
    return fieldType === "initials"
      ? truncateToWholeCharacters(getSignerInitials(signerName), 4)
      : signerName;
  });
  const drawPreviewMessage =
    drawnSignatureVersion === 0
      ? m.drawEmpty
      : m.canvasCleared(drawnSignatureVersion);
  const typedPlaceholder =
    fieldType === "initials"
      ? m.typeInitialsPlaceholder
      : m.typeSignaturePlaceholder;
  const normalizedTypedSignatureValue = typedSignatureValue.trim();
  const canApply =
    signatureMode === "typed"
      ? normalizedTypedSignatureValue.length > 0
      : Boolean(drawnSignatureDataUrl);

  function handleTypedSignatureValueChange(value: string) {
    if (fieldType === "initials") {
      setTypedSignatureValue(truncateToWholeCharacters(value.toUpperCase(), 4));
      return;
    }

    setTypedSignatureValue(value);
  }

  return (
    <DialogFrame
      description={m.signatureDescription}
      title={fieldType === "initials" ? m.addInitials : m.addSignature}
      onClose={onClose}
    >
      <Tabs
        className="gap-4"
        onValueChange={(value) => onModeChange(value as "typed" | "drawn")}
        value={signatureMode}
      >
        <TabsList className="segmented flex h-auto w-full p-1 group-data-horizontal/tabs:h-auto">
          <TabsTrigger
            className="segmented-item h-auto min-h-10 flex-1 data-active:bg-white data-active:text-(--fg) data-active:shadow-[0_1px_3px_rgba(28,29,43,0.12)] after:hidden"
            value="typed"
          >
            {m.tabType}
          </TabsTrigger>
          <TabsTrigger
            className="segmented-item h-auto min-h-10 flex-1 data-active:bg-white data-active:text-(--fg) data-active:shadow-[0_1px_3px_rgba(28,29,43,0.12)] after:hidden"
            value="drawn"
          >
            {m.tabDraw}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {signatureMode === "typed" ? (
        <div className="space-y-4">
          <label className="grid gap-1.5">
            <span className="text-[0.8125rem] font-semibold text-(--secondary)">
              {fieldType === "initials"
                ? m.typeInitialsLabel
                : m.typeSignatureLabel}
            </span>
            <input
              autoFocus
              className="field-input"
              id={`signature-modal-${fieldType}`}
              maxLength={fieldType === "initials" ? 4 : 80}
              name={`signature-modal-${fieldType}`}
              onChange={(event) =>
                handleTypedSignatureValueChange(event.target.value)
              }
              placeholder={typedPlaceholder}
              value={typedSignatureValue}
            />
          </label>

          <div className="well px-6 py-8 text-center">
            <p
              className={`text-[40px] leading-none sm:text-[52px] ${
                normalizedTypedSignatureValue
                  ? "text-(--fg)"
                  : "text-(--placeholder)"
              }`}
              style={{ fontFamily: typedSignatureFont }}
            >
              {normalizedTypedSignatureValue || typedPlaceholder}
            </p>
            <p className="mt-4 text-xs font-medium text-(--tertiary)">
              {m.renderedInSignatureStyle}
            </p>
          </div>
        </div>
      ) : (
        <div className="well p-3">
          <SignatureDrawCanvas
            ariaLabel={m.drawCanvasAria}
            emptyMessage={drawPreviewMessage}
            // The canvas unmounts while the Type tab is shown, so it is seeded
            // from the drawing that Apply would use, never a stale one.
            initialDataUrl={drawnSignatureDataUrl}
            key={drawnSignatureVersion}
            onChange={setDrawnSignatureDataUrl}
          />
          <div className="mt-2 flex justify-end">
            <ShellButton
              className="min-h-10 px-4 text-sm"
              onClick={() => {
                setDrawnSignatureDataUrl(null);
                onClearDrawnSignature();
              }}
              variant="ghost"
            >
              {m.clear}
            </ShellButton>
          </div>
        </div>
      )}

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <ShellButton onClick={onClose} variant="secondary">
          {m.cancel}
        </ShellButton>
        <ShellButton
          disabled={!canApply}
          onClick={() =>
            onApply(
              signatureMode === "drawn"
                ? {
                    imageDataUrl: drawnSignatureDataUrl,
                    inputMethod: "drawn",
                    value:
                      fieldType === "initials"
                        ? m.drawnInitials
                        : m.drawnSignature,
                  }
                : {
                    imageDataUrl: null,
                    inputMethod: "typed",
                    value: normalizedTypedSignatureValue,
                  },
            )
          }
        >
          {fieldType === "initials" ? m.applyInitials : m.applySignature}
        </ShellButton>
      </div>
    </DialogFrame>
  );
}

function SignatureDrawCanvas({
  ariaLabel,
  emptyMessage,
  initialDataUrl,
  onChange,
}: {
  ariaLabel: string;
  emptyMessage: string;
  initialDataUrl?: string | null;
  onChange: (value: string | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const storedDataUrlRef = useRef<string | null>(initialDataUrl ?? null);
  const [hasSignature, setHasSignature] = useState(Boolean(initialDataUrl));

  useEffect(() => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return;
    }

    const redrawStoredImage = () => {
      const context = canvas.getContext("2d");

      if (!context) {
        return;
      }

      context.clearRect(0, 0, canvas.width, canvas.height);

      if (!storedDataUrlRef.current) {
        return;
      }

      const image = new window.Image();

      image.onload = () => {
        context.drawImage(image, 0, 0, canvas.clientWidth, canvas.clientHeight);
      };
      image.src = storedDataUrlRef.current;
    };

    const resizeCanvas = () => {
      const ratio = Math.max(window.devicePixelRatio || 1, 1);
      const width = Math.max(canvas.offsetWidth, 1);
      const height = Math.max(canvas.offsetHeight, 1);

      canvas.width = Math.floor(width * ratio);
      canvas.height = Math.floor(height * ratio);
      const context = canvas.getContext("2d");

      if (!context) {
        return;
      }

      context.scale(ratio, ratio);
      context.lineCap = "round";
      context.lineJoin = "round";
      context.lineWidth = 2.2;
      context.strokeStyle = "#111111";
      redrawStoredImage();
    };

    resizeCanvas();
    setHasSignature(Boolean(storedDataUrlRef.current));
    window.addEventListener("resize", resizeCanvas);

    return () => {
      window.removeEventListener("resize", resizeCanvas);
    };
  }, [onChange]);

  function getCanvasPoint(event: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;

    if (!canvas) {
      return null;
    }

    const rect = canvas.getBoundingClientRect();

    if (rect.width === 0 || rect.height === 0) {
      return null;
    }

    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    return { x, y };
  }

  function commitDrawing() {
    const canvas = canvasRef.current;

    if (!canvas) {
      return;
    }

    const dataUrl = canvas.toDataURL("image/png");

    storedDataUrlRef.current = dataUrl;
    setHasSignature(true);
    onChange(dataUrl);
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    const point = getCanvasPoint(event);

    if (!canvas || !context || !point) {
      return;
    }

    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    isDrawingRef.current = true;
    lastPointRef.current = point;
    context.beginPath();
    context.arc(point.x, point.y, 1.2, 0, Math.PI * 2);
    context.fillStyle = "#111111";
    context.fill();
    context.beginPath();
    context.moveTo(point.x, point.y);
    setHasSignature(true);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    const point = getCanvasPoint(event);

    if (
      !isDrawingRef.current ||
      !canvas ||
      !context ||
      !point ||
      !lastPointRef.current
    ) {
      return;
    }

    event.preventDefault();
    context.beginPath();
    context.moveTo(lastPointRef.current.x, lastPointRef.current.y);
    context.lineTo(point.x, point.y);
    context.stroke();
    lastPointRef.current = point;
    setHasSignature(true);
  }

  function handlePointerEnd(event: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;

    if (!isDrawingRef.current || !canvas) {
      return;
    }

    event.preventDefault();
    isDrawingRef.current = false;
    lastPointRef.current = null;
    canvas.releasePointerCapture(event.pointerId);
    commitDrawing();
  }

  return (
    <div className="relative overflow-hidden rounded-xl border-2 border-dashed border-(--border-strong) bg-white">
      <canvas
        aria-label={ariaLabel}
        className="h-[220px] w-full touch-none"
        onPointerCancel={handlePointerEnd}
        onPointerDown={handlePointerDown}
        onPointerLeave={handlePointerEnd}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        ref={canvasRef}
      />
      {!hasSignature ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-(--tertiary)">
          {emptyMessage}
        </div>
      ) : null}
    </div>
  );
}

function DialogFrame({
  children,
  description,
  onClose,
  title,
}: {
  children: ReactNode;
  description: string;
  onClose: () => void;
  title: string;
}) {
  // These dialogs open from state, not from a Radix trigger, so on close
  // Radix has nowhere to send focus and it falls to the top of the page.
  // Remember what had focus when the dialog first rendered (before Radix
  // moves focus into it) and send focus back there, as a keyboard user
  // expects.
  const [returnFocusTarget] = useState(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] max-w-[600px] overflow-y-auto p-0"
        onCloseAutoFocus={(event) => {
          if (
            returnFocusTarget instanceof HTMLElement &&
            returnFocusTarget !== document.body &&
            returnFocusTarget.isConnected
          ) {
            event.preventDefault();
            returnFocusTarget.focus();
          }
        }}
        showCloseButton={false}
      >
        <div>
          <DialogHeader className="space-y-2 px-6 pt-6 sm:px-8 sm:pt-8">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div className="space-y-5 px-6 pb-6 pt-5 sm:px-8 sm:pb-8">
            {children}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function FieldStatusRow({
  isComplete,
  isInvalid,
  label,
  m,
  value,
}: {
  isComplete: boolean;
  /** Filled in, but with something the field cannot take. */
  isInvalid: boolean;
  label: string;
  m: PageMessages;
  value: string;
}) {
  return (
    <div className="well flex items-center justify-between gap-3 rounded-xl px-3.5 py-3">
      <div className="min-w-0">
        <p className="text-xs font-semibold text-(--tertiary)">{label}</p>
        <p className="mt-0.5 truncate text-sm font-semibold text-(--fg)">
          {value}
        </p>
      </div>
      <span
        className={`pill shrink-0 ${
          isInvalid
            ? "pill-danger"
            : isComplete
              ? "pill-success"
              : "pill-accent"
        }`}
      >
        {isInvalid
          ? m.statusFixThis
          : isComplete
            ? m.statusComplete
            : m.statusRequired}
      </span>
    </div>
  );
}
