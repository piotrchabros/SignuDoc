export const SIGNER_LANGUAGES = ["en", "pl"] as const;
export type SignerLanguage = (typeof SIGNER_LANGUAGES)[number];
export const DEFAULT_SIGNER_LANGUAGE: SignerLanguage = "en";

export function parseSignerLanguage(value: unknown): SignerLanguage {
  return (
    SIGNER_LANGUAGES.find((language) => language === value) ??
    DEFAULT_SIGNER_LANGUAGE
  );
}

export const SIGNER_LANGUAGE_LABELS: Record<
  SignerLanguage,
  { english: string; native: string }
> = {
  en: { english: "English", native: "English" },
  pl: { english: "Polish", native: "Polski" },
};

export function htmlLang(lang: SignerLanguage): string {
  return lang;
}
