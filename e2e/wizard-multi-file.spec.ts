import { expect, test } from "@playwright/test";
import pg from "pg";

import { e2eDatabaseUrl } from "../playwright.config";
import { signInAsAdministrator } from "./support/admin-session";
import { extractLink, waitForEmail } from "./support/outbox";
import { writeSampleDocx } from "./support/sample-docx";
import { writeLargePdf, writeSamplePdf } from "./support/sample-pdf";

// Runs after signing-flow.spec.ts, which sets up the install and its
// administrator. Two PDFs and a Word document go into one envelope, in the
// order the sender puts them, and the joined document is signed and sealed.

const TITLE = "Joined supplier pack";
const SIGNER = { email: "mia.multifile@example.com", name: "Mia Multifile" };

async function readEnvelope(envelopeId: string) {
  const database = new pg.Client({ connectionString: e2eDatabaseUrl });

  await database.connect();

  try {
    const result = await database.query<{
      pageCount: number;
      pages: string;
      signedPdfKey: string | null;
      status: string;
    }>(
      `
        select
          e.page_count as "pageCount",
          e.status,
          e.signed_pdf_key as "signedPdfKey",
          (select count(*) from public.envelope_pages p where p.envelope_id = e.id) as pages
        from public.envelopes e
        where e.id = $1
      `,
      [envelopeId],
    );

    return result.rows[0];
  } finally {
    await database.end();
  }
}

test("files chosen together become one document, in the order the sender sets, and it is signed", async ({
  browser,
  page,
}, testInfo) => {
  let envelopeId = "";

  await signInAsAdministrator(page);

  await test.step("the sender chooses two PDFs and a Word document and orders them", async () => {
    // Two pages, one page, and the Word document, which the Gotenberg
    // stand-in turns into one page: four in all.
    const firstPath = await writeSamplePdf(testInfo.outputPath("first.pdf"));
    const secondPath = await writeLargePdf(
      testInfo.outputPath("second.pdf"),
      2048,
    );
    const docxPath = await writeSampleDocx(testInfo.outputPath("terms.docx"));

    await page.goto("/envelopes/new");
    await expect(
      page.getByText("PDF or Word - up to 10 files, 20 MB each"),
    ).toBeVisible();
    await page
      .getByLabel("Upload PDF")
      .setInputFiles([firstPath, secondPath, docxPath]);
    await page.getByLabel("Envelope title").fill(TITLE);

    const files = page
      .locator("ol")
      .filter({ hasText: "terms.docx" })
      .getByRole("listitem");

    await expect(files).toHaveText([
      /first\.pdf\s*2 pages - /,
      /second\.pdf\s*1 page - /,
      /terms\.docx\s*1 page - /,
    ]);

    await page.getByRole("button", { name: "Move terms.docx up" }).click();
    await expect(files).toHaveText([
      /first\.pdf/,
      /terms\.docx/,
      /second\.pdf/,
    ]);
    await page.getByRole("button", { name: "Move first.pdf down" }).click();
    await expect(files).toHaveText([
      /terms\.docx/,
      /first\.pdf/,
      /second\.pdf/,
    ]);
    await expect(
      page.getByRole("button", { name: "Move terms.docx up" }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Move second.pdf down" }),
    ).toBeDisabled();

    await page.getByRole("button", { name: "Next ->" }).click();
    await expect(page).toHaveURL(/\/envelopes\/[^/]+\/signers$/);
    envelopeId = /\/envelopes\/([^/]+)\/signers$/.exec(page.url())?.[1] ?? "";
    expect(envelopeId).not.toBe("");

    const envelope = await readEnvelope(envelopeId);

    expect(envelope?.pageCount).toBe(4);
    expect(Number(envelope?.pages)).toBe(4);
  });

  await test.step("the sender sends the joined document", async () => {
    await page.getByLabel("Signer 1 name").fill(SIGNER.name);
    await page.getByLabel("Signer 1 email").fill(SIGNER.email);
    await page.getByRole("button", { name: "Next →" }).click();
    await expect(page).toHaveURL(/\/prepare$/);
    await page.getByRole("button", { exact: true, name: "Signature" }).click();

    const placementTarget = page.getByLabel("Place Signature on page 1");
    const box = await placementTarget.boundingBox();

    await placementTarget.click({
      position: { x: box!.width * 0.3, y: box!.height * 0.6 },
    });
    await expect(page.getByRole("status")).toHaveText("Saved");
    await page.getByRole("button", { name: "Next →" }).click();
    await expect(page).toHaveURL(/\/review$/);
    await page.getByRole("button", { name: "Send envelope" }).click();

    const confirmation = page.getByRole("dialog", {
      name: "Send this envelope?",
    });

    await confirmation.getByRole("checkbox").check();
    await confirmation.getByRole("button", { name: "Send now" }).click();
    await expect(page).toHaveURL(new RegExp(`/envelopes/${envelopeId}$`));
  });

  await test.step("the signer signs, and the joined document is sealed", async () => {
    const invitation = await waitForEmail({
      template: "signing_invitation",
      to: SIGNER.email,
    });
    const context = await browser.newContext({
      viewport: { height: 900, width: 1440 },
    });
    const signerPage = await context.newPage();

    await signerPage.goto(extractLink(invitation.text, "/sign/"));

    const consent = signerPage.getByRole("dialog", { name: "Before you sign" });

    await consent
      .getByRole("checkbox", {
        name: "I agree to use electronic records and signatures",
      })
      .check();
    await consent.getByRole("button", { name: "Agree and continue" }).click();
    await expect(consent).toBeHidden();
    await signerPage
      .getByRole("button", { exact: true, name: "Signature" })
      .click();
    await signerPage
      .getByRole("dialog", { name: "Add your signature" })
      .getByRole("button", { name: "Apply signature" })
      .click();
    await signerPage.getByRole("button", { name: "Finish" }).click();
    await signerPage
      .getByRole("dialog", { name: "Finish signing?" })
      .getByRole("button", { name: "Finish signing" })
      .click();
    await expect(signerPage).toHaveURL(/\/sign\/[^/]+\/done/);
    await context.close();

    await waitForEmail({
      template: "completion_notification",
      to: SIGNER.email,
    });

    const envelope = await readEnvelope(envelopeId);

    expect(envelope?.status).toBe("completed");
    expect(envelope?.signedPdfKey).toBeTruthy();
    expect(envelope?.pageCount).toBe(4);
  });
});
