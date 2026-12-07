import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

import { signInAsAdministrator } from "./support/admin-session";
import { extractLink, waitForEmail } from "./support/outbox";
import { writeSamplePdf } from "./support/sample-pdf";

// Runs after signing-flow.spec.ts, which sets up the install and its
// administrator. A sender picks Polish for the signers, keeps the signature
// card and names the organization a signer represents; the signer then gets
// everything in Polish, and the signed PDF ends with the card.

const SIGNER = {
  email: "olga.organizacja@example.com",
  name: "Olga Organizacja",
  organizationName: "Zielona Spółka",
  organizationRole: "Członek zarządu",
};

// The sample PDF has two pages.
const SOURCE_PAGE_COUNT = 2;

test("a sender picks Polish, a signer who represents an organization signs in Polish, and the signed PDF ends with the signature card", async ({
  browser,
  page,
}, testInfo) => {
  let envelopeId = "";

  await test.step("the upload step offers the signers' language and the signature card", async () => {
    await signInAsAdministrator(page);

    const pdfPath = await writeSamplePdf(testInfo.outputPath("options.pdf"));

    await page.goto("/envelopes/new");
    await page.getByLabel("Envelope title").fill("Umowa o współpracy");
    await page.getByLabel("Upload PDF").setInputFiles(pdfPath);

    const language = page.getByLabel("Signers' language");

    await expect(language).toHaveValue("en");
    await expect(page.getByLabel("Add signature card")).toBeChecked();
    await language.selectOption({ label: "Polski" });
    await page.getByRole("button", { name: "Next ->" }).click();
    await expect(page).toHaveURL(/\/envelopes\/[^/]+\/signers$/);
    envelopeId = /\/envelopes\/([^/]+)\/signers$/.exec(page.url())?.[1] ?? "";
  });

  await test.step("the signing order is off until the sender turns it on", async () => {
    const order = page.getByRole("switch", { name: "Set signing order" });
    const sameTime = page.getByRole("checkbox", {
      name: "Sign at the same time as Signer 1",
    });

    await page.getByRole("button", { name: "+ Add another signer" }).click();
    await expect(order).toHaveAttribute("aria-checked", "false");
    await expect(
      page.getByText("Everyone receives the invitation when you send."),
    ).toBeVisible();
    await expect(sameTime).toHaveCount(0);

    await order.click();
    await expect(order).toHaveAttribute("aria-checked", "true");
    await expect(sameTime).toBeVisible();
    await expect(sameTime).not.toBeChecked();

    await order.click();
    await expect(order).toHaveAttribute("aria-checked", "false");
    await expect(sameTime).toHaveCount(0);
    await page.getByRole("button", { name: "Remove signer 2" }).click();
    await expect(page.getByLabel("Signer 2 name")).toHaveCount(0);
  });

  await test.step("a representative needs the name of their organization", async () => {
    await page.getByLabel("Signer 1 name").fill(SIGNER.name);
    await page.getByLabel("Signer 1 email").fill(SIGNER.email);

    const kind = page.getByRole("radiogroup", { name: "Signer 1 kind" });

    await expect(
      kind.getByRole("radio", { name: "Private person" }),
    ).toBeChecked();
    await expect(page.getByLabel("Signer 1 organization name")).toHaveCount(0);
    await kind
      .getByRole("radio", { name: "Organization representative" })
      .check();

    const organizationName = page.getByLabel("Signer 1 organization name");
    const next = page.getByRole("button", { name: "Next →" });

    // Left empty, it is asked for, and the sender cannot go on.
    await organizationName.focus();
    await organizationName.blur();
    await expect(
      page.getByText("Enter the organization this person represents."),
    ).toBeVisible();
    await expect(next).toBeDisabled();

    await organizationName.fill(SIGNER.organizationName);
    await expect(next).toBeEnabled();
    await page.getByLabel("Signer 1 position").fill(SIGNER.organizationRole);
    await page.getByRole("button", { name: "Next →" }).click();
    await expect(page).toHaveURL(/\/prepare$/);
  });

  await test.step("the sender places a signature and sends", async () => {
    await page.getByRole("button", { exact: true, name: "Signature" }).click();

    const placementTarget = page.getByLabel("Place Signature on page 1");
    const box = await placementTarget.boundingBox();

    await placementTarget.click({
      position: { x: box!.width * 0.3, y: box!.height * 0.3 },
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
    await expect(page).toHaveURL(/\/envelopes\/[^/]+$/);
  });

  await test.step("the invitation is in Polish, and so is the signing page", async () => {
    const invitation = await waitForEmail({
      template: "signing_invitation",
      to: SIGNER.email,
    });

    expect(invitation.subject).toContain("podpis");
    expect(invitation.text).toContain(`Dzień dobry ${SIGNER.name},`);

    const context = await browser.newContext({
      viewport: { height: 900, width: 1440 },
    });
    const signerPage = await context.newPage();

    await signerPage.goto(extractLink(invitation.text, "/sign/"));

    const consent = signerPage.getByRole("dialog", {
      name: "Przed podpisaniem",
    });

    await consent
      .getByRole("checkbox", {
        name: "Wyrażam zgodę na korzystanie z dokumentów i podpisów elektronicznych",
      })
      .check();
    await consent
      .getByRole("button", { name: "Zgadzam się i kontynuuję" })
      .click();
    await expect(consent).toBeHidden();
    await expect(
      signerPage.getByText(
        `Podpisuje: ${SIGNER.name}, ${SIGNER.organizationRole}, ${SIGNER.organizationName}`,
      ),
    ).toBeVisible();

    await signerPage
      .getByRole("button", { exact: true, name: "Podpis" })
      .click();
    await signerPage
      .getByRole("dialog", { name: "Dodaj swój podpis" })
      .getByRole("button", { name: "Zastosuj podpis" })
      .click();
    await signerPage
      .getByRole("button", { exact: true, name: "Zakończ" })
      .click();
    await signerPage
      .getByRole("dialog", { name: "Zakończyć podpisywanie?" })
      .getByRole("button", { name: "Zakończ podpisywanie" })
      .click();
    await expect(signerPage).toHaveURL(/\/sign\/[^/]+\/done/);
    await expect(
      signerPage.getByRole("heading", { name: "Gotowe." }),
    ).toBeVisible();
    await context.close();
  });

  await test.step("the signed PDF has one page more than the source: the signature card", async () => {
    await waitForEmail({
      template: "completion_notification",
      to: SIGNER.email,
    });
    await page.goto(`/envelopes/${envelopeId}`);
    await expect(page.getByText("Completed", { exact: true })).toBeVisible();

    const download = await page.request.get(
      `/api/envelopes/${envelopeId}/download?type=signed`,
    );

    expect(download.status()).toBe(200);
    expect(download.headers()["content-type"]).toContain("application/pdf");

    const signed = await PDFDocument.load(await download.body());

    expect(signed.getPageCount()).toBe(SOURCE_PAGE_COUNT + 1);
  });
});
