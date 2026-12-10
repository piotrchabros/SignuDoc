"use client";

import Link from "next/link";

import { useBranding } from "@/components/layout/branding-provider";
import { SIGNUDOC_NAME, SIGNUDOC_URL } from "@/lib/branding";
import type { SignerLanguage } from "@/lib/i18n/languages";
import { signerMessages } from "@/lib/i18n/signer-messages";
import { PUBLIC_COPYRIGHT_YEAR, publicFooterLinks } from "@/lib/legal";
import { cn } from "@/lib/cn";
import { PERMITTED_USE_PATH } from "@/lib/permitted-uses";

type PublicLegalFooterProps = {
  className?: string;
  contentClassName?: string;
  labelVariant?: "long" | "short";
  /** The signer's language, on signing pages. Other pages are English. */
  language?: SignerLanguage;
  linkClassName?: string;
};

type FooterLink = {
  external: boolean;
  href: string;
  label: string;
};

export function PublicLegalFooter({
  className = "",
  contentClassName = "",
  labelVariant = "short",
  language = "en",
  linkClassName,
}: PublicLegalFooterProps) {
  const branding = useBranding();
  const m = signerMessages("common", language);
  const long = labelVariant === "long";
  // The hosted service's own pages, by path, in the signer's language.
  const hostedLabels: Record<string, { long: string; short: string }> = {
    "/accessibility": {
      long: m.footerAccessibilityLong,
      short: m.footerAccessibility,
    },
    "/contact": { long: m.footerContact, short: m.footerContact },
    "/privacy": { long: m.footerPrivacyLong, short: m.footerPrivacy },
    "/terms": { long: m.footerTermsLong, short: m.footerTerms },
  };
  const resolvedLinkClassName =
    linkClassName ??
    "text-[0.8125rem] font-medium text-(--tertiary) transition-colors hover:text-(--accent-ink)";
  // The hosted service links to its own pages. Any other install links to
  // whatever terms and privacy policy its organization has published.
  const links: FooterLink[] = branding.hosted
    ? publicFooterLinks.map((link) => {
        const labels =
          language === "en"
            ? { long: link.longLabel, short: link.shortLabel }
            : (hostedLabels[link.href] ?? {
                long: link.longLabel,
                short: link.shortLabel,
              });

        return {
          external: false,
          href: link.href,
          label: long ? labels.long : labels.short,
        };
      })
    : [
        ...(branding.termsUrl
          ? [
              {
                external: true,
                href: branding.termsUrl,
                label: long ? m.footerTermsLong : m.footerTerms,
              },
            ]
          : []),
        // Without the organization's own policy, signers still get a
        // notice, built from the install's settings.
        branding.privacyUrl
          ? {
              external: true,
              href: branding.privacyUrl,
              label: long ? m.footerPrivacyLong : m.footerPrivacy,
            }
          : {
              external: false,
              href: "/signer-privacy",
              label: long ? m.footerPrivacyNoticeLong : m.footerPrivacy,
            },
      ];

  // Which documents may be signed here: on every install.
  links.push({
    external: false,
    href: PERMITTED_USE_PATH,
    label: long ? m.footerPermittedUseLong : m.footerPermittedUse,
  });

  return (
    <footer className={cn("relative z-10", className)}>
      <div className={cn("page-width py-7", contentClassName)}>
        <div className="flex flex-col items-center justify-between gap-4 sm:flex-row">
          <p className="text-[0.8125rem] text-(--tertiary)">
            © {PUBLIC_COPYRIGHT_YEAR} {branding.productName}
          </p>

          {links.length > 0 ? (
            <nav
              aria-label={m.footerNavLabel}
              className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2"
            >
              {links.map((link) =>
                link.external ? (
                  <a
                    className={resolvedLinkClassName}
                    href={link.href}
                    key={link.href}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {link.label}
                  </a>
                ) : (
                  <Link
                    className={resolvedLinkClassName}
                    href={link.href}
                    key={link.href}
                  >
                    {link.label}
                  </Link>
                ),
              )}
            </nav>
          ) : null}

          {branding.hosted ? null : (
            <a
              className={resolvedLinkClassName}
              href={SIGNUDOC_URL}
              rel="noreferrer"
              target="_blank"
            >
              {m.footerPoweredBy(SIGNUDOC_NAME)}
            </a>
          )}
        </div>
      </div>
    </footer>
  );
}
