import { defineMessages } from "../define.ts";

const PL_LDQUO = "„";
const RDQUO = "”";

/**
 * Screens a signing link shows without the document (its end states and the
 * done page) and the legal footer under every signing page.
 */
export const common = defineMessages(
  {
    // A signing link that cannot be used.
    stateErrorTitle: "Something went wrong. Please try again.",
    stateErrorDescription:
      "We couldn't load this document right now. Reload the page or request a fresh signing link from the sender.",
    stateExpiredTitle: "This link has expired",
    stateExpiredDescription: "Request a new signing link from the sender.",
    stateExpiredEmbeddedDescription:
      "Ask the app you are using for a new signing link.",
    stateAlreadySignedTitle: "You've already finished",
    stateAlreadySignedDescription:
      "You already signed or approved this document. No further action is needed.",
    stateCompletedTitle: "This envelope has been completed",
    stateCompletedDescription:
      "Everyone has signed this document. No further action is needed.",
    stateVoidedTitle: "This envelope has been voided",
    stateVoidedDescription:
      "The sender cancelled this document. No further action is needed.",
    stateDeclinedTitle: "This envelope has been declined",
    stateDeclinedDescription:
      "A signer declined, or an approver rejected, this document. No further action is needed.",
    // The done page, after signing or approving.
    doneTitle: "You're all done.",
    doneFallbackTitle: "this document",
    // The sentence runs prefix, the quoted title in bold, then suffix.
    doneRecordedPrefix: (approved: boolean) =>
      `Your ${approved ? "approval" : "signature"} has been recorded for `,
    doneQuotedTitle: (title: string) => `"${title}"`,
    doneSignedSuffix: ".",
    doneApprovedSuffix: ".",
    doneEmailNote:
      "You'll receive an email with the signed document once all parties have signed.",
    doneCloseTab: "You can close this tab.",
    // Legal footer.
    footerNavLabel: "Footer",
    footerTerms: "Terms",
    footerTermsLong: "Terms of Service",
    footerPrivacy: "Privacy",
    footerPrivacyLong: "Privacy Policy",
    footerPrivacyNoticeLong: "Privacy notice",
    footerAccessibility: "Accessibility",
    footerAccessibilityLong: "Accessibility Statement",
    footerContact: "Contact",
    footerPermittedUse: "E-signatures",
    footerPermittedUseLong: "What this is for",
    footerPoweredBy: (name: string) => `Powered by ${name}`,
  },
  {
    stateErrorTitle: "Coś poszło nie tak. Proszę spróbować ponownie.",
    stateErrorDescription:
      "Nie udało się teraz wczytać dokumentu. Proszę odświeżyć stronę lub poprosić nadawcę o nowy link do podpisania.",
    stateExpiredTitle: "Ten link wygasł",
    stateExpiredDescription:
      "Proszę poprosić nadawcę o nowy link do podpisania.",
    stateExpiredEmbeddedDescription:
      "Proszę poprosić o nowy link do podpisania w aplikacji, z której Pani/Pan korzysta.",
    stateAlreadySignedTitle: "To działanie zostało już wykonane",
    stateAlreadySignedDescription:
      "Ten dokument został już przez Panią/Pana podpisany lub zatwierdzony. Nie są potrzebne żadne dalsze działania.",
    stateCompletedTitle: "Ten dokument został zakończony",
    stateCompletedDescription:
      "Wszyscy podpisali ten dokument. Nie są potrzebne żadne dalsze działania.",
    stateVoidedTitle: "Ten dokument został anulowany",
    stateVoidedDescription:
      "Nadawca anulował ten dokument. Nie są potrzebne żadne dalsze działania.",
    stateDeclinedTitle: "Ten dokument został odrzucony",
    stateDeclinedDescription:
      "Jedna z osób podpisujących odmówiła podpisania lub osoba zatwierdzająca odrzuciła ten dokument. Nie są potrzebne żadne dalsze działania.",
    doneTitle: "Gotowe.",
    doneFallbackTitle: "bez tytułu",
    doneRecordedPrefix: (approved) =>
      approved
        ? "Pani/Pana zatwierdzenie dokumentu "
        : "Pani/Pana podpis pod dokumentem ",
    doneQuotedTitle: (title) => `${PL_LDQUO}${title}${RDQUO}`,
    doneSignedSuffix: " został zarejestrowany.",
    doneApprovedSuffix: " zostało zarejestrowane.",
    doneEmailNote:
      "Gdy wszystkie strony złożą podpisy, otrzyma Pani/Pan e-mail z podpisanym dokumentem.",
    doneCloseTab: "Można już zamknąć tę kartę.",
    footerNavLabel: "Stopka",
    footerTerms: "Regulamin",
    footerTermsLong: "Regulamin usługi",
    footerPrivacy: "Prywatność",
    footerPrivacyLong: "Polityka prywatności",
    footerPrivacyNoticeLong: "Informacja o prywatności",
    footerAccessibility: "Dostępność",
    footerAccessibilityLong: "Deklaracja dostępności",
    footerContact: "Kontakt",
    footerPermittedUse: "E-podpisy",
    footerPermittedUseLong: "Do czego służy ten serwis",
    footerPoweredBy: (name) => `Obsługiwane przez ${name}`,
  },
);
