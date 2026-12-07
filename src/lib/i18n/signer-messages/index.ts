import type { SignerLanguage } from "../languages.ts";
import { card } from "./card.ts";
import { common } from "./common.ts";
import { disclosure } from "./disclosure.ts";
import { emails } from "./emails.ts";
import { signingPage } from "./signing-page.ts";
import { verification } from "./verification.ts";

export const signerMessageCatalog = {
  common,
  signingPage,
  verification,
  emails,
  disclosure,
  card,
} as const;

export function signerMessages<N extends keyof typeof signerMessageCatalog>(
  ns: N,
  lang: SignerLanguage,
): (typeof signerMessageCatalog)[N]["en"] {
  return signerMessageCatalog[ns][lang];
}
