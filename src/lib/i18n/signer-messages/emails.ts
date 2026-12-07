import { defineMessages } from "../define.ts";
import { pluralPl } from "../format.ts";

const plDays = (days: number) =>
  `${String(days)} ${pluralPl(days, { few: "dni", many: "dni", one: "dzień" })}`;
const plMinutes = (minutes: number) =>
  `${String(minutes)} ${pluralPl(minutes, { few: "minuty", many: "minut", one: "minutę" })}`;

// Titles reach these functions already quoted (and, in HTML, escaped), so
// each language picks its own quotation marks and the HTML stays safe.
export const emails = defineMessages(
  {
    greeting: (name: string) => `Hi ${name},`,

    // Invitation and reminders
    invitationSubject: (
      sender: string,
      quotedTitle: string,
      approver: boolean,
    ) =>
      `${sender} requested your ${approver ? "approval" : "signature"} on ${quotedTitle}`,
    invitationIntro: (sender: string, quotedTitle: string, product: string) =>
      `${sender} sent you ${quotedTitle} through ${product}.`,
    requestLinkText: (approver: boolean) =>
      approver
        ? "Review and approve or reject the document"
        : "Review and sign the document",
    requestLinkLead: (linkText: string) => `${linkText} here:`,
    requestDeadline: (date: string) => `This request expires on ${date}.`,
    requestNoAccount: (product: string, approver: boolean) =>
      `You do not need a ${product} account to ${approver ? "approve" : "sign"}.`,
    requestNewestLink:
      "If you receive a newer invitation or reminder link, use the newest one.",
    reminderSubjectAutomatic: (
      sender: string,
      quotedTitle: string,
      approver: boolean,
    ) =>
      `Reminder: ${sender} is waiting for your ${approver ? "approval" : "signature"} on ${quotedTitle}`,
    reminderSubjectManual: (
      sender: string,
      quotedTitle: string,
      approver: boolean,
    ) =>
      `${sender} sent you a reminder to ${approver ? "approve" : "sign"} ${quotedTitle}`,
    reminderIntroAutomatic: (
      sender: string,
      quotedTitle: string,
      product: string,
      approver: boolean,
    ) =>
      `${sender} is still waiting for your ${approver ? "approval" : "signature"} on ${quotedTitle}, sent through ${product}.`,
    reminderIntroManual: (
      sender: string,
      quotedTitle: string,
      product: string,
      approver: boolean,
    ) =>
      `${sender} sent you a reminder to ${approver ? "approve" : "sign"} ${quotedTitle} through ${product}.`,

    // Completion
    completionSubject: (quotedTitle: string) =>
      `${quotedTitle} is fully signed`,
    completionBody: (quotedTitle: string, sender: string, product: string) =>
      `${quotedTitle} from ${sender} has been fully signed in ${product}.`,
    completionCopyRequested: (sender: string) =>
      `${sender} asked for you to receive a copy.`,
    completionAttached:
      "The completed document and its certificate are attached. Keep them: they are your copy of the agreement.",
    completionReady: "The completed document and its certificate are ready.",
    completionLinksText: (days: number) =>
      `Download links (available for ${String(days)} days; an expired link offers to send a new one):`,
    completionLinksHtml: (days: number) =>
      `Download links are available for ${String(days)} days. An expired link offers to send a new one.`,
    signedPdfLabel: "Signed PDF",
    redactedCertificateLabel: "Redacted certificate",
    certificateLabel: "Certificate",
    signatureCardLabel: "Signature card",
    downloadSignedPdf: "Download signed PDF",
    downloadRedactedCertificate: "Download redacted certificate",
    downloadCertificate: "Download certificate",
    downloadSignatureCard: "Download signature card",

    // Access code
    codeSubject: (quotedTitle: string) => `Your code for ${quotedTitle}`,
    codeIntro: (quotedTitle: string, product: string) =>
      `Your code to open ${quotedTitle} in ${product} is:`,
    codeValidity: (minutes: number) =>
      `It works for ${String(minutes)} minutes. If you did not just open a signing link, ignore this email.`,

    // Void
    voidSubject: (quotedTitle: string, sender: string) =>
      `${quotedTitle} was voided by ${sender}`,
    voidIntro: (sender: string, quotedTitle: string, product: string) =>
      `${sender} voided ${quotedTitle} in ${product}.`,
    voidOutcome:
      "The signing process has been canceled. No further action is needed.",
    voidOutcomeSigned:
      "The signing process has been canceled, so the document you signed will not be completed. No further action is needed.",

    // Fresh download links
    downloadLinksSubject: (quotedTitle: string) =>
      `New download links for ${quotedTitle}`,
    downloadLinksIntro: (quotedTitle: string, product: string, days: number) =>
      `Here are new download links for ${quotedTitle} in ${product}. They work for ${String(days)} days.`,
    downloadLinksKeep:
      "Download and keep the files: they are your copy of the record.",

    // Footer
    footerTerms: "Terms of Service",
    footerPrivacyPolicy: "Privacy Policy",
    footerPrivacyNotice: "Privacy notice",
    footerContact: "Contact",
    footerQuestions: (contact: string) => `Questions? Contact ${contact}.`,
    footerSentByOrganization: (organization: string, product: string) =>
      `Sent by ${organization} using ${product}.`,
    footerSentBy: (product: string) => `Sent using ${product}.`,
  },
  {
    greeting: (name: string) => `Dzień dobry ${name},`,

    invitationSubject: (
      sender: string,
      quotedTitle: string,
      approver: boolean,
    ) =>
      `${sender} prosi o ${approver ? "zatwierdzenie" : "podpisanie"} dokumentu ${quotedTitle}`,
    invitationIntro: (sender: string, quotedTitle: string, product: string) =>
      `Dokument ${quotedTitle} został przesłany przez ${sender} za pośrednictwem ${product}.`,
    requestLinkText: (approver: boolean) =>
      approver
        ? "Zapoznaj się z dokumentem, a następnie zatwierdź lub odrzuć go"
        : "Zapoznaj się z dokumentem i podpisz go",
    requestLinkLead: (linkText: string) => `${linkText} pod tym adresem:`,
    requestDeadline: (date: string) => `Ta prośba wygasa: ${date}.`,
    requestNoAccount: (product: string, approver: boolean) =>
      `Do ${approver ? "zatwierdzenia" : "podpisania"} dokumentu nie jest potrzebne konto w ${product}.`,
    requestNewestLink:
      "W przypadku otrzymania nowszego zaproszenia lub przypomnienia należy skorzystać z najnowszego linku.",
    reminderSubjectAutomatic: (
      sender: string,
      quotedTitle: string,
      approver: boolean,
    ) =>
      `Przypomnienie: ${sender} oczekuje na ${approver ? "zatwierdzenie" : "podpisanie"} dokumentu ${quotedTitle}`,
    reminderSubjectManual: (
      sender: string,
      quotedTitle: string,
      approver: boolean,
    ) =>
      `${sender} przypomina o ${approver ? "zatwierdzeniu" : "podpisaniu"} dokumentu ${quotedTitle}`,
    reminderIntroAutomatic: (
      sender: string,
      quotedTitle: string,
      product: string,
      approver: boolean,
    ) =>
      `${sender} nadal oczekuje na ${approver ? "zatwierdzenie" : "podpisanie"} dokumentu ${quotedTitle}, przesłanego za pośrednictwem ${product}.`,
    reminderIntroManual: (
      sender: string,
      quotedTitle: string,
      product: string,
      approver: boolean,
    ) =>
      `${sender} przypomina o ${approver ? "zatwierdzeniu" : "podpisaniu"} dokumentu ${quotedTitle}, przesłanego za pośrednictwem ${product}.`,

    completionSubject: (quotedTitle: string) =>
      `Dokument ${quotedTitle} został podpisany przez wszystkie strony`,
    completionBody: (quotedTitle: string, sender: string, product: string) =>
      `Dokument ${quotedTitle} od ${sender} został podpisany przez wszystkie strony w ${product}.`,
    completionCopyRequested: (sender: string) =>
      `${sender} poprosił(a) o przesłanie Panu/Pani kopii dokumentu.`,
    completionAttached:
      "Ukończony dokument wraz z certyfikatem znajduje się w załączniku. Prosimy go zachować: stanowi Pana/Pani egzemplarz umowy.",
    completionReady: "Ukończony dokument wraz z certyfikatem jest gotowy.",
    completionLinksText: (days: number) =>
      `Linki do pobrania (ważne przez ${plDays(days)}; po wygaśnięciu linku można zamówić nowy):`,
    completionLinksHtml: (days: number) =>
      `Linki do pobrania są ważne przez ${plDays(days)}. Po wygaśnięciu linku można zamówić nowy.`,
    signedPdfLabel: "Podpisany plik PDF",
    redactedCertificateLabel: "Certyfikat (wersja z zanonimizowanymi danymi)",
    certificateLabel: "Certyfikat",
    signatureCardLabel: "Karta podpisów",
    downloadSignedPdf: "Pobierz podpisany plik PDF",
    downloadRedactedCertificate:
      "Pobierz certyfikat (wersja z zanonimizowanymi danymi)",
    downloadCertificate: "Pobierz certyfikat",
    downloadSignatureCard: "Pobierz Kartę podpisów",

    codeSubject: (quotedTitle: string) =>
      `Kod dostępu do dokumentu ${quotedTitle}`,
    codeIntro: (quotedTitle: string, product: string) =>
      `Jednorazowy kod dostępu do dokumentu ${quotedTitle} w ${product}:`,
    codeValidity: (minutes: number) =>
      `Kod jest ważny przez ${plMinutes(minutes)}. Jeśli dokument nie był właśnie otwierany przez link do podpisu, prosimy zignorować tę wiadomość.`,

    voidSubject: (quotedTitle: string, sender: string) =>
      `Dokument ${quotedTitle} został unieważniony przez ${sender}`,
    voidIntro: (sender: string, quotedTitle: string, product: string) =>
      `Dokument ${quotedTitle} został unieważniony przez ${sender} w ${product}.`,
    voidOutcome:
      "Proces podpisywania został anulowany. Nie są wymagane żadne dalsze działania.",
    voidOutcomeSigned:
      "Proces podpisywania został anulowany, dlatego dokument podpisany przez Pana/Panią nie zostanie ukończony. Nie są wymagane żadne dalsze działania.",

    downloadLinksSubject: (quotedTitle: string) =>
      `Nowe linki do pobrania dokumentu ${quotedTitle}`,
    downloadLinksIntro: (quotedTitle: string, product: string, days: number) =>
      `Poniżej znajdują się nowe linki do pobrania dokumentu ${quotedTitle} w ${product}. Są ważne przez ${plDays(days)}.`,
    downloadLinksKeep:
      "Prosimy pobrać i zachować pliki: stanowią Pana/Pani egzemplarz dokumentacji.",

    footerTerms: "Regulamin",
    footerPrivacyPolicy: "Polityka prywatności",
    footerPrivacyNotice: "Informacja o prywatności",
    footerContact: "Kontakt",
    footerQuestions: (contact: string) =>
      `Pytania? Prosimy o kontakt: ${contact}.`,
    footerSentByOrganization: (organization: string, product: string) =>
      `Wiadomość wysłana przez ${organization} za pomocą ${product}.`,
    footerSentBy: (product: string) =>
      `Wiadomość wysłana za pomocą ${product}.`,
  },
);
