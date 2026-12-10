import { apiError } from "@/lib/api/http";
import { handleApi } from "@/lib/api/route";
import { createDownloadResponse } from "@/lib/download-response";
import { getSenderEnvelopeDownload } from "@/lib/downloads";

type Context = { params: Promise<{ file: string; id: string }> };

const FILE_TYPES = {
  certificate: "evidence",
  "signature-card": "signature-card",
  signed: "signed",
} as const;

// The signed PDF (once completed), the certificate of completion (once
// completed, declined or voided), or the separate signature card of a
// completed provider-signed envelope.
export async function GET(request: Request, context: Context) {
  const { file, id } = await context.params;

  return handleApi(
    request,
    "read",
    "api_envelope_file_failure",
    async ({ actor }) => {
      // Own keys only, so a name like "constructor" is a 404 too.
      const type = Object.hasOwn(FILE_TYPES, file)
        ? FILE_TYPES[file as keyof typeof FILE_TYPES]
        : undefined;

      if (!type) {
        return apiError(
          404,
          "not_found",
          "Ask for files/signed, files/certificate or files/signature-card.",
        );
      }

      return createDownloadResponse(
        await getSenderEnvelopeDownload(actor.userId, id, type),
      );
    },
  );
}
