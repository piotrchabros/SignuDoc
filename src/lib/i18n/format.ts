import type { SignerLanguage } from "./languages.ts";

const MONTHS: Record<SignerLanguage, readonly string[]> = {
  en: [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ],
  pl: [
    "stycznia",
    "lutego",
    "marca",
    "kwietnia",
    "maja",
    "czerwca",
    "lipca",
    "sierpnia",
    "września",
    "października",
    "listopada",
    "grudnia",
  ],
};

const pad = (n: number) => String(n).padStart(2, "0");

/** "7 December 2026" | "7 grudnia 2026", always in UTC. */
export function formatSignerDate(unix: number, lang: SignerLanguage): string {
  const date = new Date(unix * 1000);
  return `${date.getUTCDate()} ${MONTHS[lang][date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** "7 December 2026, 14:03 UTC" | "7 grudnia 2026, 14:03 UTC". */
export function formatSignerDateTime(
  unix: number,
  lang: SignerLanguage,
): string {
  const date = new Date(unix * 1000);
  return `${formatSignerDate(unix, lang)}, ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
}

/** Polish plural: 1 -> one, 2-4 (not 12-14) -> few, everything else -> many. */
export function pluralPl(
  n: number,
  forms: { one: string; few: string; many: string },
): string {
  const abs = Math.abs(n);
  if (abs === 1) return forms.one;
  const lastTwo = abs % 100;
  const last = abs % 10;
  if (
    Number.isInteger(abs) &&
    last >= 2 &&
    last <= 4 &&
    !(lastTwo >= 12 && lastTwo <= 14)
  ) {
    return forms.few;
  }
  return forms.many;
}
