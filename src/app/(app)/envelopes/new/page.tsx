import { connection } from "next/server";

import { UploadShell } from "@/components/envelopes/upload-shell";
import { getAuthSession } from "@/lib/auth/server";
import { readUploadCapabilities } from "@/lib/document-integrations";
import { supportsDirectUploads } from "@/lib/services/storage";
import { buildPendingUploadPrefix } from "@/lib/services/storage-keys";

export default async function NewEnvelopePage() {
  // Word conversion and Google Drive are set in the environment at run
  // time, not when the app is built.
  await connection();

  // On Vercel Blob the browser sends each file straight to storage, into
  // this user's pending folder. With local storage it goes through the app.
  const session = supportsDirectUploads() ? await getAuthSession() : null;

  return (
    <UploadShell
      capabilities={readUploadCapabilities(
        session ? buildPendingUploadPrefix(session.user.id) : null,
      )}
    />
  );
}
