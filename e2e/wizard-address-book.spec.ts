import { expect, test } from "@playwright/test";
import pg from "pg";

import { e2eDatabaseUrl } from "../playwright.config";
import { signInAsAdministrator } from "./support/admin-session";
import { writeSamplePdf } from "./support/sample-pdf";

// Runs after signing-flow.spec.ts, which sets up the install and its
// administrator. A contact saved on the Contacts page is offered as a
// signer, and a new signer can be saved to the contacts from the wizard.

const SAVED = {
  email: "petra.pickering@example.com",
  name: "Petra Pickering",
  organizationName: "Pickering Supplies",
  organizationRole: "Purchasing lead",
};
const NEW = { email: "nora.newcontact@example.com", name: "Nora Newcontact" };

async function deleteContacts() {
  const database = new pg.Client({ connectionString: e2eDatabaseUrl });

  await database.connect();

  try {
    await database.query(
      "delete from public.address_book_contacts where lower(email) = any($1::text[])",
      [[SAVED.email, NEW.email]],
    );
  } finally {
    await database.end();
  }
}

async function countContacts(email: string): Promise<number> {
  const database = new pg.Client({ connectionString: e2eDatabaseUrl });

  await database.connect();

  try {
    const result = await database.query<{ count: string }>(
      "select count(*) as count from public.address_book_contacts where lower(email) = $1",
      [email],
    );

    return Number(result.rows[0]?.count ?? "0");
  } finally {
    await database.end();
  }
}

test.beforeAll(deleteContacts);
// Later tests type signer names too, and must not be offered these.
test.afterAll(deleteContacts);

test("a saved contact is offered as a signer, and a new signer is saved to the contacts", async ({
  page,
}, testInfo) => {
  await signInAsAdministrator(page);

  await test.step("the sender adds a contact on the Contacts page", async () => {
    await page
      .getByRole("link", { exact: true, name: "Contacts" })
      .first()
      .click();
    await expect(page).toHaveURL(/\/address-book$/);
    await page.getByRole("button", { name: "Add contact" }).first().click();

    const dialog = page.getByRole("dialog", { name: "Add contact" });

    await dialog.getByLabel("Name").fill(SAVED.name);
    await dialog.getByLabel("Email").fill(SAVED.email);
    await dialog
      .getByRole("group", { name: "Kind of contact" })
      .getByRole("button", { name: "Organization representative" })
      .click();
    await dialog.getByLabel("Organization name").fill(SAVED.organizationName);
    await dialog
      .getByLabel("Role or position (optional)")
      .fill(SAVED.organizationRole);
    await dialog.getByRole("button", { name: "Save contact" }).click();
    await expect(dialog).toBeHidden();

    const contacts = page.getByRole("list", { name: "Contacts" });

    await expect(contacts).toContainText(SAVED.name);
    await expect(contacts).toContainText(SAVED.email);

    await expect(contacts).toContainText(SAVED.organizationName);

    await page.getByLabel("Search contacts").fill("supplies");
    await expect(contacts.getByRole("listitem")).toHaveCount(1);
  });

  await test.step("the contact is offered on the signers step", async () => {
    const pdfPath = await writeSamplePdf(testInfo.outputPath("contacts.pdf"));

    await page.goto("/envelopes/new");
    await page.getByLabel("Envelope title").fill("Contacts as signers");
    await page.getByLabel("Upload PDF").setInputFiles(pdfPath);
    await page.getByRole("button", { name: "Next ->" }).click();
    await expect(page).toHaveURL(/\/envelopes\/[^/]+\/signers$/);

    await page.getByLabel("Signer 1 name").pressSequentially("Pe");

    const suggestions = page.getByRole("group", {
      name: "Contact suggestions",
    });

    await suggestions
      .getByRole("button", { name: new RegExp(SAVED.name) })
      .click();
    await expect(page.getByLabel("Signer 1 name")).toHaveValue(SAVED.name);
    await expect(page.getByLabel("Signer 1 email")).toHaveValue(SAVED.email);
    await expect(suggestions).toBeHidden();
    // The contact represents an organization, and so does the signer.
    await expect(
      page
        .getByRole("radiogroup", { name: "Signer 1 kind" })
        .getByRole("radio", { name: "Organization representative" }),
    ).toBeChecked();
    await expect(page.getByLabel("Signer 1 organization name")).toHaveValue(
      SAVED.organizationName,
    );
    await expect(page.getByLabel("Signer 1 position")).toHaveValue(
      SAVED.organizationRole,
    );
    // Already a contact, so there is nothing to save.
    await expect(page.getByLabel("Save signer 1 to contacts")).toHaveCount(0);
  });

  await test.step("a new signer is saved to the contacts on Next", async () => {
    await page.getByRole("button", { name: "+ Add another signer" }).click();
    await page.getByLabel("Signer 2 name").fill(NEW.name);
    await page.getByLabel("Signer 2 email").fill(NEW.email);

    const saveToContacts = page.getByLabel("Save signer 2 to contacts");

    await expect(saveToContacts).not.toBeChecked();
    await saveToContacts.check();
    await page.getByRole("button", { name: "Next →" }).click();
    await expect(page).toHaveURL(/\/prepare$/);

    await expect.poll(() => countContacts(NEW.email)).toBe(1);
    expect(await countContacts(SAVED.email)).toBe(1);

    await page.goto("/address-book");
    await expect(page.getByRole("list", { name: "Contacts" })).toContainText(
      NEW.name,
    );
  });
});
