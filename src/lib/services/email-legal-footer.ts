import { SIGNUDOC_NAME, type Branding } from "../branding.ts";
import { type SignerLanguage } from "../i18n/languages.ts";
import { signerMessages } from "../i18n/signer-messages/index.ts";
import { getEnv, type EnvSource } from "../utils/env.ts";
import { escapeHtml } from "../utils/html.ts";
import { requireConfigValue } from "./service-config.ts";

type EmailBodyContent = {
  htmlBody: string;
  textBody: string;
};

type FooterOptions = { language?: SignerLanguage };

// No environment variable is called "language", so its presence tells the
// options object from an environment.
function isFooterOptions(
  value: EnvSource | FooterOptions,
): value is FooterOptions {
  return "language" in value;
}

type FooterLink = {
  label: string;
  url: string;
};

// Links may be pages on this site ("/terms") or the organization's own
// absolute URLs. Either way the email gets an absolute URL.
function buildFooterLinks(
  branding: Branding,
  env: EnvSource,
  language: SignerLanguage,
): FooterLink[] {
  const m = signerMessages("emails", language);
  const candidates: Array<[label: string, url: string | null]> = [
    [m.footerTerms, branding.termsUrl],
    // Without the organization's own policy, the notice built from the
    // install's settings.
    branding.privacyUrl || branding.hosted
      ? [m.footerPrivacyPolicy, branding.privacyUrl]
      : [m.footerPrivacyNotice, getEnv(env).appUrl ? "/signer-privacy" : null],
    [m.footerContact, branding.contactUrl],
  ];
  const links = candidates.filter((candidate): candidate is [string, string] =>
    Boolean(candidate[1]),
  );

  if (links.length === 0) {
    return [];
  }

  const appUrl = requireConfigValue("app", "APP_URL", getEnv(env).appUrl);

  return links.map(([label, url]) => ({
    label,
    url: new URL(url, appUrl).toString(),
  }));
}

/**
 * The install's logo for the top of an email, or nothing when it has none.
 * Email programs fetch it from this site, so it needs the site's address;
 * many hide pictures until asked, which is why the name is the alt text.
 */
function buildLogoHeader(branding: Branding, env: EnvSource): string {
  const appUrl = getEnv(env).appUrl;

  if (!branding.logoUrl || !appUrl) {
    return "";
  }

  const source = new URL(branding.logoUrl, appUrl).toString();

  return [
    '<p style="margin:0 0 24px;">',
    `<img src="${escapeHtml(source)}" alt="${escapeHtml(branding.productName)}" height="40" `,
    'style="display:block;height:40px;width:auto;max-width:240px;border:0;" />',
    "</p>",
  ].join("");
}

/**
 * Appends the footer every email to a person carries: the install's terms,
 * privacy and contact links, where it has them. On a neutral install the
 * footer also names the organization's support address and says the message
 * was sent with SignuDoc, and the organization's logo, when it has one,
 * goes at the top.
 *
 * The footer's wording follows `language` (English by default). It can be
 * given as `{ language }` in place of the environment, or after it.
 */
export function withUserEmailLegalFooter(
  input: EmailBodyContent,
  branding: Branding,
  envOrOptions: EnvSource | FooterOptions = process.env,
  options: FooterOptions = {},
): EmailBodyContent {
  const optionsInThirdPlace = isFooterOptions(envOrOptions);
  const env: EnvSource = optionsInThirdPlace ? process.env : envOrOptions;
  const language =
    (optionsInThirdPlace ? envOrOptions : options).language ?? "en";
  const m = signerMessages("emails", language);
  const links = buildFooterLinks(branding, env, language);
  const logoHeader = buildLogoHeader(branding, env);
  const textLines: string[] = [];
  const htmlLines: string[] = [];

  for (const link of links) {
    textLines.push("", `${link.label}:`, link.url);
    htmlLines.push(`<a href="${escapeHtml(link.url)}">${link.label}</a>`);
  }

  if (!branding.hosted) {
    if (branding.supportAddress) {
      textLines.push("", m.footerQuestions(branding.supportAddress));
      htmlLines.push(
        m.footerQuestions(
          `<a href="mailto:${escapeHtml(branding.supportAddress)}">${escapeHtml(branding.supportAddress)}</a>`,
        ),
      );
    }

    const sentBy = branding.organizationName
      ? m.footerSentByOrganization(branding.organizationName, SIGNUDOC_NAME)
      : m.footerSentBy(SIGNUDOC_NAME);

    textLines.push("", sentBy);
    htmlLines.push(escapeHtml(sentBy));
  }

  if (htmlLines.length === 0) {
    return logoHeader
      ? { htmlBody: `${logoHeader}${input.htmlBody}`, textBody: input.textBody }
      : input;
  }

  const htmlFooter = [
    '<hr style="margin:24px 0;border:none;border-top:1px solid #e2e2e2;" />',
    `<p>${htmlLines.join("<br />")}</p>`,
  ].join("");

  return {
    htmlBody: `${logoHeader}${input.htmlBody}${htmlFooter}`,
    // Each entry starts with an empty line; one more newline puts that
    // empty line between the message and the footer.
    textBody: `${input.textBody}\n${textLines.join("\n")}`,
  };
}
