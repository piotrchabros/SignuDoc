import { expect, test } from "@playwright/test";
import pg from "pg";

import { e2eDatabaseUrl } from "../playwright.config";
import { signInAsAdministrator } from "./support/admin-session";
import { writeSamplePdf } from "./support/sample-pdf";

// Runs after signing-flow.spec.ts, which sets up the install and its
// administrator.

async function countDrafts(title: string): Promise<number> {
  const database = new pg.Client({ connectionString: e2eDatabaseUrl });

  await database.connect();

  try {
    const result = await database.query<{ total: number }>(
      `select count(*)::int as total from envelopes where title = $1`,
      [title],
    );

    return result.rows[0]?.total ?? 0;
  } finally {
    await database.end();
  }
}

test("Back from Add signers stays in the same draft", async ({
  page,
}, testInfo) => {
  // A retry makes its own draft, so it counts only its own.
  const TITLE = `Back from signers ${String(testInfo.retry)}`;

  await signInAsAdministrator(page);

  const pdfPath = await writeSamplePdf(testInfo.outputPath("back.pdf"));

  await page.goto("/envelopes/new");
  await page.getByLabel("Envelope title").fill(TITLE);
  await page.getByLabel("Upload PDF").setInputFiles(pdfPath);
  await page.getByRole("button", { name: "Next ->" }).click();
  await expect(page).toHaveURL(/\/envelopes\/[^/]+\/signers$/);

  const envelopeId =
    /\/envelopes\/([^/]+)\/signers$/.exec(page.url())?.[1] ?? "";

  await page.getByRole("link", { name: "← Back" }).click();

  // The draft's own page, not a blank upload form that would make another.
  await expect(page).toHaveURL(new RegExp(`/envelopes/${envelopeId}$`));
  await expect(page.getByRole("heading", { name: TITLE })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Continue editing" }),
  ).toBeVisible();
  expect(await countDrafts(TITLE)).toBe(1);
});

test("the signing order the sender set is still set on coming back to Add signers", async ({
  page,
}, testInfo) => {
  await signInAsAdministrator(page);

  const pdfPath = await writeSamplePdf(testInfo.outputPath("order.pdf"));

  await page.goto("/envelopes/new");
  await page.getByLabel("Envelope title").fill("Order kept on the way back");
  await page.getByLabel("Upload PDF").setInputFiles(pdfPath);
  await page.getByRole("button", { name: "Next ->" }).click();
  await expect(page).toHaveURL(/\/envelopes\/[^/]+\/signers$/);

  const envelopeId =
    /\/envelopes\/([^/]+)\/signers$/.exec(page.url())?.[1] ?? "";
  const order = page.getByRole("switch", { name: "Set signing order" });

  await page.getByLabel("Signer 1 name").fill("Odette Order");
  await page.getByLabel("Signer 1 email").fill("odette.order@example.com");
  await page.getByRole("button", { name: "+ Add another signer" }).click();
  await page.getByLabel("Signer 2 name").fill("Otis Order");
  await page.getByLabel("Signer 2 email").fill("otis.order@example.com");

  // Left off, it is off on the way back: both signers share the one step.
  await expect(order).toHaveAttribute("aria-checked", "false");
  await page.getByRole("button", { name: "Next →" }).click();
  await expect(page).toHaveURL(/\/prepare$/);
  await page.goto(`/envelopes/${envelopeId}/signers`);
  await expect(page.getByLabel("Signer 2 name")).toHaveValue("Otis Order");
  await expect(order).toHaveAttribute("aria-checked", "false");

  // Turned on, each signer has a step of their own, and it comes back on.
  await order.click();
  await expect(order).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Next →" }).click();
  await expect(page).toHaveURL(/\/prepare$/);
  await page.getByRole("link", { exact: true, name: "Back" }).click();
  await expect(page).toHaveURL(new RegExp(`/envelopes/${envelopeId}/signers$`));
  await expect(page.getByLabel("Signer 2 name")).toHaveValue("Otis Order");
  await expect(order).toHaveAttribute("aria-checked", "true");
  await expect(
    page.getByRole("checkbox", { name: "Sign at the same time as Signer 1" }),
  ).not.toBeChecked();
});
