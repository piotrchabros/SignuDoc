import assert from "node:assert/strict";
import { test } from "node:test";

import { type Branding } from "../branding.ts";
import { buildSigningInvitationEmail } from "./signing-invitation-email.ts";
import {
  buildDownloadLinksEmail,
  buildSignerCompletionEmail,
  buildSigningCodeEmail,
  buildVoidNotificationEmail,
} from "./signer-emails.ts";

const branding: Branding = {
  brandColor: null,
  contactUrl: null,
  hosted: false,
  logoUrl: null,
  organizationName: "Acme Corp",
  privacyUrl: null,
  productName: "Acme Sign",
  signupAvailable: true,
  supportAddress: null,
  termsUrl: null,
};

const base = {
  branding,
  envelopeTitle: "Umowa <A>",
  senderName: "Jan Kowalski",
  signerEmail: "anna@example.com",
  signerName: "Anna Nowak",
};

test("the English completion email is unchanged and has no card line by default", () => {
  const email = buildSignerCompletionEmail({
    ...base,
    attached: false,
    envelopeId: "env_1",
    evidenceDownloadUrl: "https://x.test/e",
    signedDownloadUrl: "https://x.test/s",
  });

  assert.equal(email.subject, '"Umowa <A>" is fully signed');
  assert.equal(email.template, "completion_notification");
  assert.equal(
    email.textBody.split("\n\nSent by")[0],
    [
      "Hi Anna Nowak,",
      "",
      '"Umowa <A>" from Jan Kowalski has been fully signed in Acme Sign.',
      "The completed document and its certificate are ready.",
      "",
      "Download links (available for 7 days; an expired link offers to send a new one):",
      "Signed PDF: https://x.test/s",
      "Redacted certificate: https://x.test/e",
    ].join("\n"),
  );
  assert.ok(
    email.htmlBody?.includes("&ldquo;Umowa &lt;A&gt;&rdquo; from Jan Kowalski"),
  );
  assert.ok(!email.htmlBody?.includes("signature card"));
});

test("the Polish completion email is in Polish and links the signature card", () => {
  const email = buildSignerCompletionEmail({
    ...base,
    attached: true,
    copyOnly: true,
    envelopeId: "env_1",
    evidenceDownloadUrl: "https://x.test/e",
    language: "pl",
    signatureCardDownloadUrl: "https://x.test/c",
    signedDownloadUrl: "https://x.test/s",
  });

  assert.equal(
    email.subject,
    "Dokument „Umowa <A>” został podpisany przez wszystkie strony",
  );
  assert.ok(email.textBody.startsWith("Dzień dobry Anna Nowak,"));
  assert.ok(email.textBody.includes("ważne przez 7 dni"));
  assert.ok(email.textBody.includes("Karta podpisów: https://x.test/c"));
  assert.ok(email.textBody.includes("Wiadomość wysłana przez Acme Corp"));
  assert.ok(email.htmlBody?.includes("&bdquo;Umowa &lt;A&gt;&rdquo;"));
  assert.ok(email.htmlBody?.includes("Pobierz Kartę podpisów"));
  assert.ok(!/Hi |signed/.test(email.textBody));
});

test("the signing code email, English and Polish", () => {
  const en = buildSigningCodeEmail({ ...base, code: "123456", minutes: 10 });
  assert.equal(en.subject, 'Your code for "Umowa <A>"');
  assert.equal(en.template, "signing_code");
  assert.ok(en.textBody.includes("It works for 10 minutes."));

  const pl = buildSigningCodeEmail({
    ...base,
    code: "123456",
    language: "pl",
    minutes: 10,
  });
  assert.equal(pl.subject, "Kod dostępu do dokumentu „Umowa <A>”");
  assert.ok(pl.textBody.includes("Kod jest ważny przez 10 minut."));
  assert.ok(pl.textBody.includes("\n123456\n"));
  assert.ok(pl.htmlBody?.includes(">123456</p>"));

  for (const [minutes, text] of [
    [1, "1 minutę"],
    [2, "2 minuty"],
    [5, "5 minut"],
  ] as const) {
    assert.ok(
      buildSigningCodeEmail({
        ...base,
        code: "1",
        language: "pl",
        minutes,
      }).textBody.includes(text),
    );
  }
});

test("the void notification, English and Polish", () => {
  const input = { ...base, envelopeId: "env_1" };
  const en = buildVoidNotificationEmail({ ...input, signerSigned: true });
  assert.equal(en.subject, '"Umowa <A>" was voided by Jan Kowalski');
  assert.ok(
    en.textBody.includes("so the document you signed will not be completed"),
  );

  const pl = buildVoidNotificationEmail({ ...input, language: "pl" });
  assert.equal(
    pl.subject,
    "Dokument „Umowa <A>” został unieważniony przez Jan Kowalski",
  );
  assert.ok(pl.textBody.includes("Proces podpisywania został anulowany."));
  assert.equal(pl.template, "void_notification");
});

test("the download links email, English and Polish", () => {
  const input = {
    ...base,
    evidenceUrl: "https://x.test/e",
    signedUrl: "https://x.test/s",
  };
  const en = buildDownloadLinksEmail(input);
  assert.equal(en.subject, 'New download links for "Umowa <A>"');
  assert.ok(en.textBody.includes("They work for 7 days."));
  assert.ok(en.textBody.includes("Certificate: https://x.test/e"));

  const pl = buildDownloadLinksEmail({
    ...input,
    language: "pl",
    signatureCardUrl: "https://x.test/c",
    signedUrl: null,
  });
  assert.equal(pl.subject, "Nowe linki do pobrania dokumentu „Umowa <A>”");
  assert.ok(pl.textBody.includes("Certyfikat: https://x.test/e"));
  assert.ok(pl.textBody.includes("Karta podpisów: https://x.test/c"));
  assert.ok(!pl.textBody.includes("Podpisany plik PDF"));
  assert.equal(pl.template, "download_links");
});

test("the invitation defaults to English and can be Polish for a signer or approver", () => {
  const input = {
    ...base,
    expiresAt: 1_800_000_000,
    signingUrl: "https://x.test/sign/1",
  };
  const en = buildSigningInvitationEmail(input);
  assert.equal(
    en.subject,
    'Jan Kowalski requested your signature on "Umowa <A>"',
  );
  assert.ok(en.textBody.includes("Review and sign the document here:"));

  const pl = buildSigningInvitationEmail({ ...input, language: "pl" });
  assert.equal(
    pl.subject,
    "Jan Kowalski prosi o podpisanie dokumentu „Umowa <A>”",
  );
  assert.ok(
    pl.textBody.includes("Ta prośba wygasa: 15 stycznia 2027, 08:00 UTC."),
  );
  assert.ok(
    pl.textBody.includes(
      "Do podpisania dokumentu nie jest potrzebne konto w Acme Sign.",
    ),
  );

  const approver = buildSigningInvitationEmail({
    ...input,
    language: "pl",
    role: "approver",
  });
  assert.equal(
    approver.subject,
    "Jan Kowalski prosi o zatwierdzenie dokumentu „Umowa <A>”",
  );
  assert.ok(approver.textBody.includes("zatwierdź lub odrzuć"));
});
