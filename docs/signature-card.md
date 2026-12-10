# Signature card

The signature card is a page at the end of the signed PDF that lists everyone who signed or approved, and how.

## What it shows

- The document: title, envelope ID, the SHA-256 of the original, who sent it, when it was sent and when it was completed, and the language.
- One entry for each signer or approver: name, email, whether they are a private person or an organization representative (with the organization and position), the step they signed in, whether they signed or approved, the date and time, the **full IP address**, the device, how they were identified (email link, access code, emailed or texted code, account, embedded signing or the signing provider), and the signature type.
- All times are in UTC, and the card says so.
- A line to check the document at the install's Verify page.

The card runs onto as many pages as it needs, is numbered "Page N of M", and is in the envelope's [signer language](signer-language.md).

## Where it goes

- **Simple signatures (SignuDoc signatures):** the card is added as the last page or pages of the signed PDF, before the seal. Page numbers of the document and the coordinates of fields do not change, since the card comes after the last page.
- **Advanced and qualified signatures (eID Easy or a CSC provider):** each provider signature covers the PDF as it was signed, so adding pages to it would break the signatures. The card is a **separate PDF**, sealed by SignuDoc. Download it from the envelope page, from `GET /api/v1/envelopes/{id}/files/signature-card`, or from the emailed download links (file type `signature-card`).

## Verify

The Verify page accepts the signed PDF, the certificate and the separate signature card. For a card it answers with `fileKind` `signature-card`.

## Turning it off

The card is on for each new envelope. Turn it off in the wizard's options, or with `"signatureCard": false` in the API. Envelopes that existed before this release have no card.

## Upgrading and rolling back

The migrations `20261207090000_signer_language_signature_card.sql` and `20261207100000_signer_kind.sql` add columns to `envelopes` and `signers`. Envelopes that already existed get `signature_card = false`. An older version of the app ignores the columns and adds no card; cards already added stay in the signed PDFs.
