import { SigningDoneShell } from "@/components/signing/signing-done-shell";
import { parseSignerLanguage } from "@/lib/i18n/languages";

type SignDonePageProps = {
  searchParams?: Promise<{
    approved?: string | string[];
    lang?: string | string[];
    title?: string | string[];
  }>;
};

export default async function SignDonePage({
  searchParams,
}: SignDonePageProps) {
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const envelopeTitle = Array.isArray(resolvedSearchParams?.title)
    ? resolvedSearchParams.title[0]
    : resolvedSearchParams?.title;
  const language = parseSignerLanguage(
    Array.isArray(resolvedSearchParams?.lang)
      ? resolvedSearchParams.lang[0]
      : resolvedSearchParams?.lang,
  );

  return (
    <SigningDoneShell
      approved={resolvedSearchParams?.approved === "1"}
      envelopeTitle={envelopeTitle}
      language={language}
    />
  );
}
