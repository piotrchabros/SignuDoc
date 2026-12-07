import { defineMessages } from "../define.ts";
import { pluralPl } from "../format.ts";

const LDQUO = "“";
const RDQUO = "”";
const PL_LDQUO = "„";

/** Every string on the live signing page (signing-live-shell.tsx). */
export const signingPage = defineMessages(
  {
    // Field labels on the document (short) and in the field itself.
    canvasSign: "Sign",
    canvasInitial: "Initial",
    canvasText: "Text",
    canvasChoose: "Choose",
    fieldDate: "Date",
    fieldName: "Name",
    fieldCheckbox: "Checkbox",
    fieldNumber: "Number",
    fieldOption: "Option",
    fieldField: "Field",
    labelSignHere: "Sign here",
    labelInitialHere: "Initial here",
    labelEnterText: "Enter text",
    labelEnterNumber: "Enter a number",
    labelChooseOne: "Choose one",
    dropdownNoAnswer: "No answer",
    // Summary labels in the side panel.
    summarySignature: "Signature",
    summaryInitials: "Initials",
    summaryText: "Text input",
    summaryDropdown: "Dropdown",
    summaryChoice: "Choice",
    // Values shown in the side panel.
    valueTapToSign: "Tap to sign",
    valueNotANumber: "Not a number",
    valueChecked: "Checked",
    valueUnchecked: "Unchecked",
    valueOptional: "Optional",
    // Field problems.
    numberEntryMessage: "Enter a number, such as 1250 or 12.5.",
    tooLongAnswer: (maxCharacters: number) =>
      `This answer is too long to fit in its box on the document. Shorten it to ${maxCharacters} characters or fewer.`,
    tooLongAnswerPanel: (page: number, maxCharacters: number) =>
      `A text box on page ${page} is full: shorten your answer to ${maxCharacters} characters or fewer so all of it fits on the document.`,
    invalidNumberPanel: "A number field marked in red does not hold a number.",
    // Errors and confirmations.
    defaultSubmitError:
      "We couldn't finish signing right now. Reload the page or request a fresh signing link from the sender.",
    defaultDeclineError:
      "We couldn't record your decline right now. Reload the page or request a fresh signing link from the sender.",
    consentSaveError: "Your agreement could not be saved right now.",
    tooManyAttempts: "Too many attempts. Wait a moment and try again.",
    declinedTitle: "You declined to sign",
    declinedDescription:
      "Your decline has been recorded. No further action is needed, and this link no longer opens the document.",
    rejectedTitle: "You rejected this document",
    rejectedDescription:
      "Your rejection has been recorded and the sender has been told. No further action is needed, and this link no longer opens the document.",
    // Signing provider problems.
    providerCancelled: (provider: string) =>
      `You did not finish signing at ${provider}. Nothing was signed, so you can try again.`,
    providerExpired:
      "Your earlier signing session ended before it finished. Nothing was signed, so you can try again.",
    providerName: (provider: string) =>
      `The certificate you signed with at ${provider} is not in the name this document was sent to. Nothing was signed. If the name is wrong, ask the sender to send the document again under the name on your certificate.`,
    providerFailed: (provider: string) =>
      `${provider} could not complete your signature. Nothing was signed. Try again, or ask the sender for help.`,
    // Header.
    fromSender: (sender: string) => `From ${sender}`,
    downloadPdf: "Download PDF",
    decline: "Decline",
    reject: "Reject",
    approverNotice: (sender: string, title: string) =>
      `${sender} asks you to review ${LDQUO}${title}${RDQUO} and approve or reject it. You have nothing to fill in, and nothing of yours is added to the document.`,
    // Page navigation and toolbar.
    previousPage: "Previous page",
    nextPage: "Next page",
    documentPage: "Document page",
    pageOf: (page: number, total: number) => `Page ${page} of ${total}`,
    toolbarReady: "Ready to finish",
    toolbarRemaining: (count: number) => `${count} required remaining`,
    toolbarNoFields: "No fields on this page",
    toolbarLocked: "Locked values visible",
    toolbarSignerView: "Current signer view",
    zoomOut: "Zoom out",
    zoomIn: "Zoom in",
    zoomFit: "Fit",
    // Side panel.
    eyebrowApprover: "Approver",
    eyebrowSigner: "Current signer",
    signingAs: (name: string, role: string | null, organization: string) =>
      `Signing as ${name}${role ? `, ${role}` : ""}, ${organization}`,
    readyToFinish: "Ready to finish",
    allRequiredComplete: "All required fields complete",
    requiredRemaining: (count: number) =>
      `${count} required field${count === 1 ? "" : "s"} remaining`,
    lockedValuesNote:
      "Previous signer values stay visible but locked. Only your assigned fields are interactive.",
    approve: "Approve",
    finish: "Finish",
    assignedFields: "Assigned fields",
    summaryRowLabel: (label: string, page: number) => `${label} · Page ${page}`,
    statusFixThis: "Fix this",
    statusComplete: "Complete",
    statusRequired: "Required",
    // Finish dialog.
    finishTitleApprover: "Approve this document?",
    finishTitleSigner: "Finish signing?",
    finishDescriptionApprover: (title: string, sender: string) =>
      `You are approving "${title}" from ${sender}.`,
    finishDescriptionSigner: (title: string, sender: string) =>
      `You are signing "${title}" from ${sender}.`,
    finishApproverBody:
      "By clicking Approve, you confirm that you reviewed this document and approve it. Your approval is recorded in its audit trail and certificate. You place no signature on the document.",
    providerIntroQualified:
      "This document asks for a qualified electronic signature, made with a certificate in your own name.",
    providerIntroAdvanced:
      "This document asks for an advanced electronic signature, made with a certificate in your own name.",
    providerNext: (provider: string) =>
      `Next, ${provider} asks you to confirm who you are and to approve the signature. When it is done, you come back here. By continuing, you confirm that your signature is intended to be binding for this document.`,
    finishSignerBody:
      "By clicking Finish, you confirm that your electronic signature is intended to be binding for this document.",
    part11MeaningHeading: "Meaning of your signature",
    part11ConfirmAria: "I confirm the meaning of my signature",
    part11ConfirmText:
      "I confirm this meaning. My name, the date and time, and this meaning will be printed with my signature.",
    part11Reauth: "Enter your account's email address and password to sign.",
    emailAddress: "Email address",
    password: "Password",
    back: "Back",
    approving: "Approving...",
    preparing: "Preparing...",
    continueToProvider: (provider: string) => `Continue to ${provider}`,
    finishing: "Finishing...",
    finishSigning: "Finish signing",
    // Consent dialog.
    consentDescriptionApprover: (sender: string, title: string) =>
      `${sender} sent you "${title}" to review and approve electronically.`,
    consentDescriptionSigner: (sender: string, title: string) =>
      `${sender} sent you "${title}" to sign electronically.`,
    consentTitleApprover: "Before you approve",
    consentTitleSigner: "Before you sign",
    consentAria: "I agree to use electronic records and signatures",
    agreeAndContinue: "Agree and continue",
    // Decline dialog.
    declineDescriptionApprover: (sender: string) =>
      `The sender (${sender}) will be notified that you rejected it. This ends the envelope for everyone and cannot be undone.`,
    declineDescriptionSigner: (sender: string) =>
      `The sender (${sender}) will be notified that you declined. This ends the envelope for everyone and cannot be undone.`,
    declineTitleApprover: "Reject this document?",
    declineTitleSigner: "Decline to sign?",
    declineReason: "Reason (optional)",
    declineReasonPlaceholder: "I'd like to discuss some terms first...",
    cancel: "Cancel",
    rejecting: "Rejecting...",
    declining: "Declining...",
    declineToSign: "Decline to sign",
    // Signature dialog.
    signatureDescription:
      "By signing, you agree that this electronic signature is the legal equivalent of your manual signature.",
    addInitials: "Add your initials",
    addSignature: "Add your signature",
    tabType: "Type",
    tabDraw: "Draw",
    typeInitialsLabel: "Type initials",
    typeSignatureLabel: "Type signature",
    typeInitialsPlaceholder: "Type your initials",
    typeSignaturePlaceholder: "Type your signature",
    renderedInSignatureStyle: "Rendered in signature style",
    drawEmpty: "Draw with mouse or finger",
    canvasCleared: (count: number) =>
      `Canvas cleared ${count} time${count === 1 ? "" : "s"}`,
    drawCanvasAria: "Draw signature canvas",
    clear: "Clear",
    drawnInitials: "Drawn initials",
    drawnSignature: "Drawn signature",
    applyInitials: "Apply initials",
    applySignature: "Apply signature",
    previewInitials: "Initials preview",
    previewSignature: "Signature preview",
    completedStampAlt: (name: string, isInitials: boolean) =>
      `${name} completed ${isInitials ? "initials" : "signature"}`,
  },
  {
    canvasSign: "Podpisz",
    canvasInitial: "Parafuj",
    canvasText: "Tekst",
    canvasChoose: "Wybierz",
    fieldDate: "Data",
    fieldName: "Imię i nazwisko",
    fieldCheckbox: "Pole wyboru",
    fieldNumber: "Liczba",
    fieldOption: "Opcja",
    fieldField: "Pole",
    labelSignHere: "Podpisz tutaj",
    labelInitialHere: "Parafuj tutaj",
    labelEnterText: "Wpisz tekst",
    labelEnterNumber: "Wpisz liczbę",
    labelChooseOne: "Wybierz jedną opcję",
    dropdownNoAnswer: "Brak odpowiedzi",
    summarySignature: "Podpis",
    summaryInitials: "Parafa",
    summaryText: "Pole tekstowe",
    summaryDropdown: "Lista rozwijana",
    summaryChoice: "Wybór",
    valueTapToSign: "Dotknij, aby podpisać",
    valueNotANumber: "To nie jest liczba",
    valueChecked: "Zaznaczone",
    valueUnchecked: "Niezaznaczone",
    valueOptional: "Opcjonalne",
    numberEntryMessage: "Należy wpisać liczbę, na przykład 1250 lub 12.5.",
    tooLongAnswer: (maxCharacters) =>
      `Ta odpowiedź jest zbyt długa, aby zmieścić się w polu na dokumencie. Należy ją skrócić do ${maxCharacters} znaków lub mniej.`,
    tooLongAnswerPanel: (page, maxCharacters) =>
      `Pole tekstowe na stronie ${page} jest pełne. Należy skrócić odpowiedź do ${maxCharacters} znaków lub mniej, aby cała zmieściła się na dokumencie.`,
    invalidNumberPanel:
      "Pole liczbowe oznaczone na czerwono nie zawiera liczby.",
    defaultSubmitError:
      "Nie udało się teraz dokończyć podpisywania. Należy odświeżyć stronę lub poprosić nadawcę o nowy link do podpisu.",
    defaultDeclineError:
      "Nie udało się teraz zapisać odmowy. Należy odświeżyć stronę lub poprosić nadawcę o nowy link do podpisu.",
    consentSaveError: "Nie udało się teraz zapisać zgody.",
    tooManyAttempts:
      "Zbyt wiele prób. Należy chwilę odczekać i spróbować ponownie.",
    declinedTitle: "Odmówiono podpisania",
    declinedDescription:
      "Odmowa została zapisana. Nie są potrzebne żadne dalsze działania, a ten link nie otwiera już dokumentu.",
    rejectedTitle: "Odrzucono ten dokument",
    rejectedDescription:
      "Odrzucenie zostało zapisane, a nadawca został o nim poinformowany. Nie są potrzebne żadne dalsze działania, a ten link nie otwiera już dokumentu.",
    providerCancelled: (provider) =>
      `Podpisywanie w usłudze ${provider} nie zostało zakończone. Nic nie zostało podpisane, więc można spróbować ponownie.`,
    providerExpired:
      "Poprzednia sesja podpisywania zakończyła się przed jego ukończeniem. Nic nie zostało podpisane, więc można spróbować ponownie.",
    providerName: (provider) =>
      `Certyfikat użyty w usłudze ${provider} nie jest wystawiony na dane, na które wysłano ten dokument. Nic nie zostało podpisane. Jeśli dane są nieprawidłowe, należy poprosić nadawcę o ponowne wysłanie dokumentu na imię i nazwisko widniejące w certyfikacie.`,
    providerFailed: (provider) =>
      `Usługa ${provider} nie mogła dokończyć podpisu. Nic nie zostało podpisane. Można spróbować ponownie lub poprosić nadawcę o pomoc.`,
    fromSender: (sender) => `Od: ${sender}`,
    downloadPdf: "Pobierz PDF",
    decline: "Odmów podpisania",
    reject: "Odrzuć",
    approverNotice: (sender, title) =>
      `${sender} prosi o zapoznanie się z dokumentem ${PL_LDQUO}${title}${RDQUO} oraz jego zatwierdzenie lub odrzucenie. Nie trzeba niczego wypełniać, a żadne Pani/Pana dane nie zostaną dodane do dokumentu.`,
    previousPage: "Poprzednia strona",
    nextPage: "Następna strona",
    documentPage: "Strona dokumentu",
    pageOf: (page, total) => `Strona ${page} z ${total}`,
    toolbarReady: "Gotowe do zakończenia",
    toolbarRemaining: (count) => `Pozostało wymaganych: ${count}`,
    toolbarNoFields: "Brak pól na tej stronie",
    toolbarLocked: "Widoczne zablokowane wartości",
    toolbarSignerView: "Widok osoby podpisującej",
    zoomOut: "Pomniejsz",
    zoomIn: "Powiększ",
    zoomFit: "Dopasuj",
    eyebrowApprover: "Osoba zatwierdzająca",
    eyebrowSigner: "Aktualna osoba podpisująca",
    signingAs: (name, role, organization) =>
      `Podpisuje: ${name}${role ? `, ${role}` : ""}, ${organization}`,
    readyToFinish: "Gotowe do zakończenia",
    allRequiredComplete: "Wszystkie wymagane pola są wypełnione",
    requiredRemaining: (count) =>
      pluralPl(count, {
        one: `Pozostało ${count} wymagane pole`,
        few: `Pozostały ${count} wymagane pola`,
        many: `Pozostało ${count} wymaganych pól`,
      }),
    lockedValuesNote:
      "Wartości wprowadzone przez wcześniejsze osoby podpisujące pozostają widoczne, ale są zablokowane. Aktywne są wyłącznie pola przypisane do Pani/Pana.",
    approve: "Zatwierdź",
    finish: "Zakończ",
    assignedFields: "Przypisane pola",
    summaryRowLabel: (label, page) => `${label} · Strona ${page}`,
    statusFixThis: "Popraw",
    statusComplete: "Gotowe",
    statusRequired: "Wymagane",
    finishTitleApprover: "Zatwierdzić ten dokument?",
    finishTitleSigner: "Zakończyć podpisywanie?",
    finishDescriptionApprover: (title, sender) =>
      `Zatwierdza Pani/Pan dokument ${PL_LDQUO}${title}${RDQUO} od nadawcy ${sender}.`,
    finishDescriptionSigner: (title, sender) =>
      `Podpisuje Pani/Pan dokument ${PL_LDQUO}${title}${RDQUO} od nadawcy ${sender}.`,
    finishApproverBody:
      "Klikając „Zatwierdź”, potwierdza Pani/Pan zapoznanie się z tym dokumentem i jego zatwierdzenie. Zatwierdzenie zostanie zapisane w ścieżce audytu i certyfikacie dokumentu. Na dokumencie nie jest składany żaden podpis.",
    providerIntroQualified:
      "Ten dokument wymaga kwalifikowanego podpisu elektronicznego, składanego za pomocą certyfikatu wystawionego na Pani/Pana imię i nazwisko.",
    providerIntroAdvanced:
      "Ten dokument wymaga zaawansowanego podpisu elektronicznego, składanego za pomocą certyfikatu wystawionego na Pani/Pana imię i nazwisko.",
    providerNext: (provider) =>
      `Następnie usługa ${provider} poprosi o potwierdzenie tożsamości i zatwierdzenie podpisu. Po jego zakończeniu nastąpi powrót na tę stronę. Kontynuując, potwierdza Pani/Pan, że Pani/Pana podpis ma być wiążący dla tego dokumentu.`,
    finishSignerBody:
      "Klikając „Zakończ”, potwierdza Pani/Pan, że Pani/Pana podpis elektroniczny ma być wiążący dla tego dokumentu.",
    part11MeaningHeading: "Znaczenie Pani/Pana podpisu",
    part11ConfirmAria: "Potwierdzam znaczenie mojego podpisu",
    part11ConfirmText:
      "Potwierdzam to znaczenie. Moje imię i nazwisko, data i godzina oraz to znaczenie zostaną umieszczone przy moim podpisie.",
    part11Reauth: "Aby podpisać, należy wpisać adres e-mail i hasło do konta.",
    emailAddress: "Adres e-mail",
    password: "Hasło",
    back: "Wstecz",
    approving: "Zatwierdzanie...",
    preparing: "Przygotowywanie...",
    continueToProvider: (provider) => `Przejdź do usługi ${provider}`,
    finishing: "Kończenie...",
    finishSigning: "Zakończ podpisywanie",
    consentDescriptionApprover: (sender, title) =>
      `${sender} przesyła Pani/Panu dokument ${PL_LDQUO}${title}${RDQUO} do elektronicznego zapoznania się i zatwierdzenia.`,
    consentDescriptionSigner: (sender, title) =>
      `${sender} przesyła Pani/Panu dokument ${PL_LDQUO}${title}${RDQUO} do elektronicznego podpisania.`,
    consentTitleApprover: "Przed zatwierdzeniem",
    consentTitleSigner: "Przed podpisaniem",
    consentAria:
      "Wyrażam zgodę na korzystanie z dokumentów i podpisów elektronicznych",
    agreeAndContinue: "Zgadzam się i kontynuuję",
    declineDescriptionApprover: (sender) =>
      `Nadawca (${sender}) zostanie powiadomiony o odrzuceniu dokumentu. Zakończy to obieg dokumentu dla wszystkich uczestników i nie będzie można tego cofnąć.`,
    declineDescriptionSigner: (sender) =>
      `Nadawca (${sender}) zostanie powiadomiony o odmowie podpisania. Zakończy to obieg dokumentu dla wszystkich uczestników i nie będzie można tego cofnąć.`,
    declineTitleApprover: "Odrzucić ten dokument?",
    declineTitleSigner: "Odmówić podpisania?",
    declineReason: "Powód (opcjonalnie)",
    declineReasonPlaceholder: "Najpierw chcę omówić niektóre warunki...",
    cancel: "Anuluj",
    rejecting: "Odrzucanie...",
    declining: "Odmawianie...",
    declineToSign: "Odmów podpisania",
    signatureDescription:
      "Składając podpis, wyraża Pani/Pan zgodę, że ten podpis elektroniczny jest prawnym odpowiednikiem Pani/Pana podpisu odręcznego.",
    addInitials: "Dodaj swoją parafę",
    addSignature: "Dodaj swój podpis",
    tabType: "Wpisz",
    tabDraw: "Narysuj",
    typeInitialsLabel: "Wpisz parafę",
    typeSignatureLabel: "Wpisz podpis",
    typeInitialsPlaceholder: "Wpisz swoją parafę",
    typeSignaturePlaceholder: "Wpisz swój podpis",
    renderedInSignatureStyle: "Wyświetlono w stylu podpisu",
    drawEmpty: "Narysuj myszą lub palcem",
    canvasCleared: (count) =>
      `Pole rysowania wyczyszczono ${count} ${count === 1 ? "raz" : "razy"}`,
    drawCanvasAria: "Pole do rysowania podpisu",
    clear: "Wyczyść",
    drawnInitials: "Narysowana parafa",
    drawnSignature: "Narysowany podpis",
    applyInitials: "Zastosuj parafę",
    applySignature: "Zastosuj podpis",
    previewInitials: "Podgląd parafy",
    previewSignature: "Podgląd podpisu",
    completedStampAlt: (name, isInitials) =>
      `${name}: ${isInitials ? "parafa" : "podpis"} złożony`,
  },
);
