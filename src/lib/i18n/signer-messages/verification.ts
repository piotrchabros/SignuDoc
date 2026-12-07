import { defineMessages } from "../define.ts";

const LDQUO = "“";
const RDQUO = "”";
const PL_LDQUO = "„";

/** The identity check before the document opens (signer-verification-screen.tsx). */
export const verification = defineMessages(
  {
    title: "Confirm it's you",
    intro: (senderName: string, envelopeTitle: string) =>
      `${senderName} asked for a check before you open ${LDQUO}${envelopeTitle}${RDQUO}.`,
    step: (step: number, total: number) => ` Step ${step} of ${total}.`,
    // The methods.
    accessCodeLabel: "Access code",
    accessCodeHelper:
      "The sender gave you this code separately, for example by phone.",
    passwordLabel: "Password",
    passwordHelper:
      "This document is signed with your own account here. Enter the password you sign in with.",
    emailCodeLabel: "Code from your email",
    emailCodeHelper:
      "We email a 6-digit code to the address this document was sent to.",
    emailLabel: "Email address",
    emailHelper: (maskedEmail: string) =>
      `The address this document was sent to (${maskedEmail}).`,
    // Notices about the emailed code.
    codeSent: (maskedEmail: string) => `A code was sent to ${maskedEmail}.`,
    newCodeSent: (maskedEmail: string) =>
      `A new code was sent to ${maskedEmail}.`,
    codeAlreadySent: (maskedEmail: string) =>
      `A code was already sent to ${maskedEmail} less than a minute ago, so no new email went out. Use that code, or send a new one when the countdown on the button ends.`,
    codeResendReady: (maskedEmail: string) =>
      `A code was sent to ${maskedEmail}. If it has not arrived, you can send a new one now.`,
    // Buttons.
    continue: "Continue",
    emailMeCode: "Email me a code",
    resendIn: (seconds: number) => `Send a new code in ${seconds}s`,
    sendNewCode: "Send a new code",
    // Errors. The server's messages are English; the Polish page shows
    // these in their place.
    sendFailed: "The code could not be sent right now.",
    checkFailed: "The code could not be checked right now.",
    enterCode: "Enter the code.",
    codeWrong: "That code is not right.",
    codeExpired: "That code has expired. Send a new one.",
    tooManyAccessCodes:
      "Too many wrong access codes. Ask the sender for the code, or for a new one.",
    tooManyAttempts: "Too many attempts. Wait a moment and try again.",
    checkRejected:
      "We couldn't confirm it's you. Check what you entered and try again.",
  },
  {
    title: "Potwierdzenie tożsamości",
    intro: (senderName, envelopeTitle) =>
      `${senderName} prosi o potwierdzenie tożsamości przed otwarciem dokumentu ${PL_LDQUO}${envelopeTitle}${RDQUO}.`,
    step: (step, total) => ` Krok ${step} z ${total}.`,
    accessCodeLabel: "Kod dostępu",
    accessCodeHelper:
      "Nadawca przekazał Pani/Panu ten kod osobno, na przykład telefonicznie.",
    passwordLabel: "Hasło",
    passwordHelper:
      "Ten dokument podpisuje się przy użyciu własnego konta w tym serwisie. Proszę wpisać hasło, którego używa Pani/Pan do logowania.",
    emailCodeLabel: "Kod z wiadomości e-mail",
    emailCodeHelper:
      "Wyślemy jednorazowy 6-cyfrowy kod na adres e-mail, na który wysłano ten dokument.",
    emailLabel: "Adres e-mail",
    emailHelper: (maskedEmail) =>
      `Adres, na który wysłano ten dokument (${maskedEmail}).`,
    codeSent: (maskedEmail) => `Kod wysłano na adres ${maskedEmail}.`,
    newCodeSent: (maskedEmail) => `Nowy kod wysłano na adres ${maskedEmail}.`,
    codeAlreadySent: (maskedEmail) =>
      `Kod został wysłany na adres ${maskedEmail} mniej niż minutę temu, dlatego nie wysłano nowej wiadomości. Proszę użyć tego kodu lub wysłać nowy po zakończeniu odliczania na przycisku.`,
    codeResendReady: (maskedEmail) =>
      `Kod wysłano na adres ${maskedEmail}. Jeśli nie dotarł, można teraz wysłać nowy.`,
    continue: "Dalej",
    emailMeCode: "Wyślij kod e-mailem",
    resendIn: (seconds) => `Wyślij nowy kod za ${seconds} s`,
    sendNewCode: "Wyślij nowy kod",
    sendFailed: "Nie udało się teraz wysłać kodu.",
    checkFailed: "Nie udało się teraz sprawdzić kodu.",
    enterCode: "Proszę wpisać kod.",
    codeWrong: "Ten kod jest nieprawidłowy.",
    codeExpired: "Ten kod wygasł. Proszę wysłać nowy.",
    tooManyAccessCodes:
      "Wprowadzono zbyt wiele błędnych kodów dostępu. Proszę poprosić nadawcę o kod lub o nowy kod.",
    tooManyAttempts:
      "Zbyt wiele prób. Proszę chwilę odczekać i spróbować ponownie.",
    checkRejected:
      "Nie udało się potwierdzić tożsamości. Proszę sprawdzić wprowadzone dane i spróbować ponownie.",
  },
);
