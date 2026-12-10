import { expect, test } from "@playwright/test";
import pg from "pg";

import { e2eDatabaseUrl } from "../playwright.config";
import { signInAsAdministrator } from "./support/admin-session";
import { writeSamplePdf } from "./support/sample-pdf";

// Runs after signing-flow.spec.ts, which sets up the install and its
// administrator. An administrator adds company signers, and the default one
// is added as the last signer of a new envelope.

const CASEY = {
  email: "casey.countersign@example.com",
  jobTitle: "Director",
  name: "Casey Countersign",
};
const ROBIN = {
  email: "robin.reserve@example.com",
  jobTitle: "Head of legal",
  name: "Robin Reserve",
};

// Every company signer goes, whoever made it: a default left behind would
// add a signer to every envelope the later tests make.
async function deleteCompanySigners() {
  const database = new pg.Client({ connectionString: e2eDatabaseUrl });

  await database.connect();

  try {
    await database.query("delete from public.company_signers");
  } finally {
    await database.end();
  }
}

test.beforeAll(deleteCompanySigners);
test.afterAll(deleteCompanySigners);

test("the default company signer is added last, and the sender can switch or remove them", async ({
  page,
}, testInfo) => {
  let envelopeId = "";

  await signInAsAdministrator(page);

  await test.step("an administrator adds two company signers and picks the default", async () => {
    await page.goto("/settings");

    const form = page.locator("form").filter({
      has: page.getByRole("button", { name: "Add company signer" }),
    });

    for (const [signer, isDefault] of [
      [CASEY, true],
      [ROBIN, false],
    ] as const) {
      await form.getByLabel("Name").fill(signer.name);
      await form.getByLabel("Email").fill(signer.email);
      await form.getByLabel("Role or position").fill(signer.jobTitle);
      await form.getByLabel("Make default").setChecked(isDefault);
      await form.getByRole("button", { name: "Add company signer" }).click();
      await expect(
        page.getByRole("list", { name: "Company signers" }),
      ).toContainText(signer.email);
    }

    const list = page.getByRole("list", { name: "Company signers" });
    const casey = list.getByRole("listitem").filter({ hasText: CASEY.email });
    const robin = list.getByRole("listitem").filter({ hasText: ROBIN.email });

    await expect(casey.getByText("Default", { exact: true })).toBeVisible();
    await robin.getByRole("button", { name: "Make default" }).click();
    await expect(robin.getByText("Default", { exact: true })).toBeVisible();
    await expect(casey.getByText("Default", { exact: true })).toHaveCount(0);
  });

  await test.step("a new envelope has the default company signer last", async () => {
    const pdfPath = await writeSamplePdf(
      testInfo.outputPath("company-signer.pdf"),
    );

    await page.goto("/envelopes/new");
    await page.getByLabel("Envelope title").fill("Countersigned agreement");
    await page.getByLabel("Upload PDF").setInputFiles(pdfPath);
    await page.getByRole("button", { name: "Next ->" }).click();
    await expect(page).toHaveURL(/\/envelopes\/[^/]+\/signers$/);
    envelopeId = /\/envelopes\/([^/]+)\/signers$/.exec(page.url())?.[1] ?? "";

    await expect(page.getByLabel("Signer 1 name")).toHaveValue("");
    await expect(page.getByLabel("Signer 2 name")).toHaveValue(ROBIN.name);
    await expect(page.getByLabel("Signer 2 email")).toHaveValue(ROBIN.email);
    await expect(page.getByLabel("Signer 3 name")).toHaveCount(0);
    // Last in the list, but with no signing order they are invited with
    // everyone else.
    await expect(
      page.getByRole("switch", { name: "Set signing order" }),
    ).toHaveAttribute("aria-checked", "false");
    // A company signer signs for the organization, with their job title.
    await expect(
      page.getByText(
        new RegExp(`Signs as a representative of .+, ${ROBIN.jobTitle}\\.`),
      ),
    ).toBeVisible();
    await expect(page.getByLabel("Signer 2 kind")).toHaveCount(0);
    await expect(page.getByText("Company signer", { exact: true })).toHaveCount(
      1,
    );
    await expect(
      page.getByRole("button", { name: "+ Add company signer" }),
    ).toBeDisabled();
  });

  await test.step("the sender switches to the other company signer", async () => {
    await page
      .getByLabel("Signer 2 company signer")
      .selectOption({ label: `${CASEY.name} — ${CASEY.jobTitle}` });
    await expect(page.getByLabel("Signer 2 name")).toHaveValue(CASEY.name);
    await expect(page.getByLabel("Signer 2 email")).toHaveValue(CASEY.email);
  });

  await test.step("the sender removes the company signer", async () => {
    await page.getByRole("button", { name: "Remove signer 2" }).click();
    await expect(page.getByLabel("Signer 2 name")).toHaveCount(0);
    await expect(page.getByText("Company signer", { exact: true })).toHaveCount(
      0,
    );
    await expect(
      page.getByRole("button", { name: "+ Add company signer" }),
    ).toBeEnabled();

    await page.getByLabel("Signer 1 name").fill("Owen Outside");
    await page.getByLabel("Signer 1 email").fill("owen.outside@example.com");
    await page.getByRole("button", { name: "Next →" }).click();
    await expect(page).toHaveURL(/\/prepare$/);

    const database = new pg.Client({ connectionString: e2eDatabaseUrl });

    await database.connect();

    try {
      const signers = await database.query<{
        companySignerId: string | null;
        email: string;
      }>(
        `select email, company_signer_id as "companySignerId" from public.signers where envelope_id = $1`,
        [envelopeId],
      );

      expect(signers.rows).toEqual([
        { companySignerId: null, email: "owen.outside@example.com" },
      ]);
    } finally {
      await database.end();
    }
  });
});
