# Signer language

Each envelope has a **signer language**, English (`en`) or Polish (`pl`). It is chosen when the envelope is made, in the wizard or with `signerLanguage` in the API, and is English when left out.

## What is translated

- The signing page and what the signer sees before and after signing.
- Emails to signers and copy recipients: invitations, reminders and the finished document.
- The [signature card](signature-card.md).
- The built-in electronic records disclosure. The Polish version has the suffix `-pl` on its version string, so what each signer agreed to is on record.

## What is not

- A **custom disclosure** your organization wrote is shown as written, in every language.
- The **Part 11 meaning** text (approval, review, responsibility, authorship) stays in English.
- The sender's own screens, the certificate of completion and the audit trail stay in English.

## Signers' organization

A signer is a private person or an **organization representative**, who has an organization and a position (for example Director). In the wizard the position field is labeled "Signer N position". Company signers in Settings become representatives of the organization name in Settings, with their job title as the position.
