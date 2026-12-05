import { handleCompanySignerChange } from "@/lib/company-signer-routes";
import {
  deleteCompanySigner,
  updateCompanySigner,
} from "@/lib/company-signers";

type CompanySignerRouteContext = {
  params: Promise<{
    id: string;
  }>;
};

// Changes a company signer: any of { name, email, jobTitle, isDefault }.
// Administrators only.
export async function PATCH(
  request: Request,
  context: CompanySignerRouteContext,
) {
  const { id } = await context.params;

  return handleCompanySignerChange(
    request,
    "company_signer_update_failure",
    async (actor, body) => updateCompanySigner(actor, id, await body()),
  );
}

// Deletes a company signer. Administrators only.
export async function DELETE(
  request: Request,
  context: CompanySignerRouteContext,
) {
  const { id } = await context.params;

  return handleCompanySignerChange(
    request,
    "company_signer_delete_failure",
    (actor) => deleteCompanySigner(actor, id),
  );
}
