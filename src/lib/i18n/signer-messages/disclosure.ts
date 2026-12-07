import { defineMessages } from "../define.ts";

// The built-in electronic records disclosure. English is the wording the
// disclosure version "2026-11-13" names: change it only with a new version.
export const disclosure = defineMessages(
  {
    consentStatement:
      "I have read the disclosure above, I can open and save PDF files on this device, and I agree to use electronic records and signatures for this document.",
    contact: (sender: string, address: string) => `${sender} at ${address}`,
    useHeading: "Using electronic records and signatures",
    useText: (sender: string) =>
      `${sender} asks you to receive this document and sign it electronically instead of on paper. If you agree, your electronic signature has the same effect as a handwritten one, and the documents you receive this way count as delivered to you in writing.`,
    paperHeading: "You can choose paper instead",
    paperText: (sender: string, contact: string) =>
      `You do not have to agree. To sign on paper instead, or to ask for a paper copy of any document after signing, contact ${contact}. A paper copy is free unless ${sender} tells you otherwise before you ask.`,
    withdrawHeading: "Withdrawing your agreement",
    withdrawText: (contact: string) =>
      `You can withdraw this agreement at any time before you sign by declining or by telling ${contact}. Withdrawing does not undo a signature you already gave.`,
    needHeading: "What you need",
    needText:
      "A current web browser and a device that can open and save PDF files. You will receive the signed document by email, so keep your email address up to date with the sender. Download and keep the signed copy: it is your record.",
    coversHeading: "This agreement covers",
    coversText:
      "This document and the notices about it that are sent to you through this site.",
  },
  {
    consentStatement:
      "Zapoznałem(-am) się z powyższą informacją, mogę otwierać i zapisywać pliki PDF na tym urządzeniu i wyrażam zgodę na posługiwanie się w odniesieniu do tego dokumentu dokumentami i podpisami w formie elektronicznej.",
    contact: (sender: string, address: string) => `${sender} (${address})`,
    useHeading: "Dokumenty i podpisy elektroniczne",
    useText: (sender: string) =>
      `${sender} zwraca się do Pana/Pani z prośbą o otrzymanie tego dokumentu i podpisanie go w formie elektronicznej zamiast papierowej. W razie wyrażenia zgody podpis elektroniczny ma taki sam skutek jak podpis własnoręczny, a dokumenty otrzymane w ten sposób uważa się za doręczone Panu/Pani na piśmie.`,
    paperHeading: "Może Pan/Pani wybrać formę papierową",
    paperText: (sender: string, contact: string) =>
      `Wyrażenie zgody nie jest obowiązkowe. Aby podpisać dokument w formie papierowej albo po podpisaniu zażądać papierowej kopii dowolnego dokumentu, należy skontaktować się z: ${contact}. Papierowa kopia jest bezpłatna, chyba że ${sender} poinformuje Pana/Panią inaczej przed złożeniem żądania.`,
    withdrawHeading: "Cofnięcie zgody",
    withdrawText: (contact: string) =>
      `Zgodę można cofnąć w dowolnym momencie przed podpisaniem dokumentu, odmawiając jego podpisania albo informując o tym: ${contact}. Cofnięcie zgody nie unieważnia podpisu złożonego wcześniej.`,
    needHeading: "Wymagania techniczne",
    needText:
      "Aktualna przeglądarka internetowa oraz urządzenie umożliwiające otwieranie i zapisywanie plików PDF. Podpisany dokument zostanie wysłany e-mailem, dlatego należy utrzymywać aktualny adres e-mail u nadawcy. Podpisaną kopię należy pobrać i zachować, ponieważ stanowi ona Pana/Pani dokumentację.",
    coversHeading: "Zakres zgody",
    coversText:
      "Zgoda dotyczy tego dokumentu oraz powiadomień o nim przesyłanych za pośrednictwem tej strony.",
  },
);
