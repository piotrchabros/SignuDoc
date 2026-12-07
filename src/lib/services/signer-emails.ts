import { type Branding } from "../branding.ts";
import { type SignerLanguage } from "../i18n/languages.ts";
import { signerMessages } from "../i18n/signer-messages/index.ts";
import { RECIPIENT_DOWNLOAD_LINK_TTL_SECONDS } from "../types/domain.ts";
import { escapeHtml } from "../utils/html.ts";
import { withUserEmailLegalFooter } from "./email-legal-footer.ts";
import { type TransactionalEmailMessage } from "./email.ts";

const DOWNLOAD_LINK_TTL_DAYS =
  RECIPIENT_DOWNLOAD_LINK_TTL_SECONDS / (24 * 60 * 60);

/** A title in the language's quotation marks, as plain text. */
export function quoteEmailTitle(
  title: string,
  language: SignerLanguage,
): string {
  return language === "pl" ? `„${title}”` : `"${title}"`;
}

/** A title in the language's quotation marks, escaped for an HTML body. */
export function quoteEmailTitleHtml(
  title: string,
  language: SignerLanguage,
): string {
  return language === "pl"
    ? `&bdquo;${escapeHtml(title)}&rdquo;`
    : `&ldquo;${escapeHtml(title)}&rdquo;`;
}

/** Wraps the body in the legal footer and returns the finished message. */
function finishEmail(input: {
  branding: Branding;
  htmlBody: string;
  language: SignerLanguage;
  subject: string;
  template: TransactionalEmailMessage["template"];
  textBody: string;
  to: string;
}): TransactionalEmailMessage {
  const legalFooter = withUserEmailLegalFooter(
    { htmlBody: input.htmlBody, textBody: input.textBody },
    input.branding,
    { language: input.language },
  );

  return {
    htmlBody: legalFooter.htmlBody,
    subject: input.subject,
    template: input.template,
    textBody: legalFooter.textBody,
    to: input.to,
  };
}

export function buildSignerCompletionEmail(input: {
  attached: boolean;
  branding: Branding;
  /** True for someone who gets a copy without having signed. */
  copyOnly?: boolean;
  envelopeId: string;
  envelopeTitle: string;
  evidenceDownloadUrl: string;
  language?: SignerLanguage;
  senderName: string;
  signatureCardDownloadUrl?: string | null;
  signedDownloadUrl: string;
  signerEmail: string;
  signerName: string;
}): TransactionalEmailMessage {
  const language = input.language ?? "en";
  const m = signerMessages("emails", language);
  const product = input.branding.productName;
  const textTitle = quoteEmailTitle(input.envelopeTitle, language);
  const htmlTitle = quoteEmailTitleHtml(input.envelopeTitle, language);
  const cardUrl = input.signatureCardDownloadUrl ?? null;
  const textBody = [
    m.greeting(input.signerName),
    "",
    m.completionBody(textTitle, input.senderName, product),
    ...(input.copyOnly ? [m.completionCopyRequested(input.senderName)] : []),
    input.attached ? m.completionAttached : m.completionReady,
    "",
    m.completionLinksText(DOWNLOAD_LINK_TTL_DAYS),
    `${m.signedPdfLabel}: ${input.signedDownloadUrl}`,
    `${m.redactedCertificateLabel}: ${input.evidenceDownloadUrl}`,
    ...(cardUrl ? [`${m.signatureCardLabel}: ${cardUrl}`] : []),
  ].join("\n");
  const htmlBody = [
    `<p>${m.greeting(escapeHtml(input.signerName))}</p>`,
    `<p>${m.completionBody(htmlTitle, escapeHtml(input.senderName), escapeHtml(product))}</p>`,
    input.copyOnly
      ? `<p>${m.completionCopyRequested(escapeHtml(input.senderName))}</p>`
      : "",
    `<p>${input.attached ? m.completionAttached : m.completionReady}</p>`,
    `<p>${m.completionLinksHtml(DOWNLOAD_LINK_TTL_DAYS)}</p>`,
    `<p><a href="${escapeHtml(input.signedDownloadUrl)}">${m.downloadSignedPdf}</a><br /><a href="${escapeHtml(input.evidenceDownloadUrl)}">${m.downloadRedactedCertificate}</a>${
      cardUrl
        ? `<br /><a href="${escapeHtml(cardUrl)}">${m.downloadSignatureCard}</a>`
        : ""
    }</p>`,
  ].join("");

  return finishEmail({
    branding: input.branding,
    htmlBody,
    language,
    subject: m.completionSubject(textTitle),
    template: "completion_notification",
    textBody,
    to: input.signerEmail,
  });
}

export function buildSigningCodeEmail(input: {
  branding: Branding;
  code: string;
  envelopeTitle: string;
  language?: SignerLanguage;
  minutes: number;
  signerEmail: string;
  signerName: string;
}): TransactionalEmailMessage {
  const language = input.language ?? "en";
  const m = signerMessages("emails", language);
  const product = input.branding.productName;
  const textBody = [
    m.greeting(input.signerName),
    "",
    m.codeIntro(quoteEmailTitle(input.envelopeTitle, language), product),
    "",
    input.code,
    "",
    m.codeValidity(input.minutes),
  ].join("\n");
  const htmlBody = [
    `<p>${m.greeting(escapeHtml(input.signerName))}</p>`,
    `<p>${m.codeIntro(quoteEmailTitleHtml(input.envelopeTitle, language), escapeHtml(product))}</p>`,
    `<p style="font-size:24px;font-weight:700;letter-spacing:4px">${input.code}</p>`,
    `<p>${m.codeValidity(input.minutes)}</p>`,
  ].join("");

  return finishEmail({
    branding: input.branding,
    htmlBody,
    language,
    subject: m.codeSubject(quoteEmailTitle(input.envelopeTitle, language)),
    template: "signing_code",
    textBody,
    to: input.signerEmail,
  });
}

export function buildVoidNotificationEmail(input: {
  branding: Branding;
  envelopeId: string;
  envelopeTitle: string;
  language?: SignerLanguage;
  senderName: string;
  signerEmail: string;
  signerName: string;
  /** The signer had already signed, so the document they signed won't be completed. */
  signerSigned?: boolean;
}): TransactionalEmailMessage {
  const language = input.language ?? "en";
  const m = signerMessages("emails", language);
  const product = input.branding.productName;
  const outcome = input.signerSigned ? m.voidOutcomeSigned : m.voidOutcome;
  const textTitle = quoteEmailTitle(input.envelopeTitle, language);
  const textBody = [
    m.greeting(input.signerName),
    "",
    m.voidIntro(input.senderName, textTitle, product),
    outcome,
  ].join("\n");
  const htmlBody = [
    `<p>${m.greeting(escapeHtml(input.signerName))}</p>`,
    `<p>${m.voidIntro(escapeHtml(input.senderName), quoteEmailTitleHtml(input.envelopeTitle, language), escapeHtml(product))}</p>`,
    `<p>${escapeHtml(outcome)}</p>`,
  ].join("");

  return finishEmail({
    branding: input.branding,
    htmlBody,
    language,
    subject: m.voidSubject(textTitle, input.senderName),
    template: "void_notification",
    textBody,
    to: input.signerEmail,
  });
}

export function buildDownloadLinksEmail(input: {
  branding: Branding;
  envelopeTitle: string;
  evidenceUrl: string;
  language?: SignerLanguage;
  signatureCardUrl?: string | null;
  signedUrl: string | null;
  signerEmail: string;
  signerName: string;
}): TransactionalEmailMessage {
  const language = input.language ?? "en";
  const m = signerMessages("emails", language);
  const product = input.branding.productName;
  const textTitle = quoteEmailTitle(input.envelopeTitle, language);
  const cardUrl = input.signatureCardUrl ?? null;
  const textBody = [
    m.greeting(input.signerName),
    "",
    m.downloadLinksIntro(textTitle, product, DOWNLOAD_LINK_TTL_DAYS),
    "",
    ...(input.signedUrl ? [`${m.signedPdfLabel}: ${input.signedUrl}`] : []),
    `${m.certificateLabel}: ${input.evidenceUrl}`,
    ...(cardUrl ? [`${m.signatureCardLabel}: ${cardUrl}`] : []),
    "",
    m.downloadLinksKeep,
  ].join("\n");
  const htmlBody = [
    `<p>${m.greeting(escapeHtml(input.signerName))}</p>`,
    `<p>${m.downloadLinksIntro(quoteEmailTitleHtml(input.envelopeTitle, language), escapeHtml(product), DOWNLOAD_LINK_TTL_DAYS)}</p>`,
    "<p>",
    input.signedUrl
      ? `<a href="${escapeHtml(input.signedUrl)}">${m.downloadSignedPdf}</a><br />`
      : "",
    `<a href="${escapeHtml(input.evidenceUrl)}">${m.downloadCertificate}</a>${
      cardUrl
        ? `<br /><a href="${escapeHtml(cardUrl)}">${m.downloadSignatureCard}</a>`
        : ""
    }</p>`,
    `<p>${m.downloadLinksKeep}</p>`,
  ].join("");

  return finishEmail({
    branding: input.branding,
    htmlBody,
    language,
    subject: m.downloadLinksSubject(textTitle),
    template: "download_links",
    textBody,
    to: input.signerEmail,
  });
}
