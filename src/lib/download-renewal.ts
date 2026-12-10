import { type DbExecutor, getDb, queryOne } from "./db/connection.ts";
import { parseSignerLanguage, type SignerLanguage } from "./i18n/languages.ts";
import {
  renewRecipientDownloadLinks,
  type RenewedDownloadLinks,
} from "./downloads.ts";
import { getBranding } from "./settings.ts";
import { recordEmailSent } from "./services/audit.ts";
import { createEmailService, type EmailService } from "./services/email.ts";
import { buildDownloadLinksEmail } from "./services/signer-emails.ts";

/** The envelope's signer language, read from the record or, failing that, the database. */
async function getEnvelopeLanguage(
  envelope: { id: string; signerLanguage?: SignerLanguage },
  database: DbExecutor,
): Promise<SignerLanguage> {
  if (envelope.signerLanguage) {
    return envelope.signerLanguage;
  }

  const row = await queryOne<{ signerLanguage: string }>(
    database,
    'SELECT signer_language AS "signerLanguage" FROM envelopes WHERE id = $1',
    [envelope.id],
  );

  return parseSignerLanguage(row?.signerLanguage);
}

/** Sends fresh download links to the signer an expired link belonged to. */
export async function sendFreshDownloadLinks(
  token: string,
  {
    database = getDb(),
    emailService = createEmailService(),
  }: { database?: DbExecutor; emailService?: EmailService } = {},
): Promise<RenewedDownloadLinks> {
  const branding = await getBranding();

  return renewRecipientDownloadLinks(token, {
    database,
    async sendLinks({
      envelope,
      evidenceUrl,
      signatureCardUrl,
      signedUrl,
      signer,
    }) {
      const language = await getEnvelopeLanguage(envelope, database);
      const message = buildDownloadLinksEmail({
        branding,
        envelopeTitle: envelope.title,
        evidenceUrl,
        language,
        signatureCardUrl,
        signedUrl,
        signerEmail: signer.email,
        signerName: signer.name,
      });
      const delivery = await emailService.send(message);

      await recordEmailSent(
        {
          envelopeId: envelope.id,
          messageId: delivery.messageId,
          recipient: signer.email,
          signerId: signer.id,
          template: "download_links",
        },
        database,
      );
    },
  });
}
