import { type Branding } from "../branding.ts";
import { formatDeadline } from "../envelope-deadline.ts";
import { type SignerLanguage } from "../i18n/languages.ts";
import { formatSignerDateTime } from "../i18n/format.ts";
import { signerMessages } from "../i18n/signer-messages/index.ts";
import { escapeHtml } from "../utils/html.ts";
import { withUserEmailLegalFooter } from "./email-legal-footer.ts";
import { type TransactionalEmailMessage } from "./email.ts";
import { quoteEmailTitle, quoteEmailTitleHtml } from "./signer-emails.ts";

type SigningInvitationEmailInput = {
  branding: Branding;
  envelopeTitle: string;
  /** The language of the email. English by default. */
  language?: SignerLanguage;
  /** The envelope's deadline, when it has one. */
  expiresAt?: number | null;
  /** An approver is asked to approve, not to sign. A signer by default. */
  role?: "approver" | "signer";
  senderName: string;
  signerEmail: string;
  signerName: string;
  signingUrl: string;
};

/** "This request expires on …", or nothing for an envelope with no deadline. */
export function buildDeadlineLine(
  expiresAt: number | null | undefined,
  language: SignerLanguage = "en",
): string | null {
  if (typeof expiresAt !== "number") {
    return null;
  }

  return signerMessages("emails", language).requestDeadline(
    language === "en"
      ? formatDeadline(expiresAt)
      : formatSignerDateTime(expiresAt, language),
  );
}

/**
 * What the person is asked to do, in the invitation and the reminders.
 * The wording is for English sentences; other languages build theirs from
 * the `emails` messages, which take the role itself.
 */
export function describeRequestedAction(
  role: "approver" | "signer" = "signer",
  language: SignerLanguage = "en",
) {
  const linkText = signerMessages("emails", language).requestLinkText(
    role === "approver",
  );

  return role === "approver"
    ? {
        accountLine: "approve",
        linkText,
        noun: "approval",
        verb: "approve",
      }
    : {
        accountLine: "sign",
        linkText,
        noun: "signature",
        verb: "sign",
      };
}

export function buildSigningInvitationEmail(
  input: SigningInvitationEmailInput,
): TransactionalEmailMessage {
  const { productName } = input.branding;
  const language = input.language ?? "en";
  const m = signerMessages("emails", language);
  const approver = input.role === "approver";
  const linkText = m.requestLinkText(approver);
  const subject = m.invitationSubject(
    input.senderName,
    quoteEmailTitle(input.envelopeTitle, language),
    approver,
  );
  const deadlineLine = buildDeadlineLine(input.expiresAt, language);
  const textBody = [
    m.greeting(input.signerName),
    "",
    m.invitationIntro(
      input.senderName,
      quoteEmailTitle(input.envelopeTitle, language),
      productName,
    ),
    "",
    m.requestLinkLead(linkText),
    input.signingUrl,
    ...(deadlineLine ? ["", deadlineLine] : []),
    "",
    m.requestNoAccount(productName, approver),
    m.requestNewestLink,
  ].join("\n");
  const htmlBody = [
    `<p>${m.greeting(escapeHtml(input.signerName))}</p>`,
    `<p>${m.invitationIntro(escapeHtml(input.senderName), quoteEmailTitleHtml(input.envelopeTitle, language), escapeHtml(productName))}</p>`,
    `<p><a href="${escapeHtml(input.signingUrl)}">${escapeHtml(linkText)}</a></p>`,
    deadlineLine ? `<p>${escapeHtml(deadlineLine)}</p>` : "",
    `<p>${escapeHtml(m.requestNoAccount(productName, approver))}</p>`,
    `<p>${m.requestNewestLink}</p>`,
  ].join("");
  const legalFooter = withUserEmailLegalFooter(
    {
      htmlBody,
      textBody,
    },
    input.branding,
    { language },
  );

  return {
    htmlBody: legalFooter.htmlBody,
    subject,
    template: "signing_invitation",
    textBody: legalFooter.textBody,
    to: input.signerEmail,
  };
}
