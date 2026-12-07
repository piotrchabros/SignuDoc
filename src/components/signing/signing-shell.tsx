"use client";

import type {
  SigningPayload,
  SigningVerificationState,
} from "@/lib/schemas/signing";
import type { SignerLanguage } from "@/lib/i18n/languages";
import { signerMessages } from "@/lib/i18n/signer-messages";
import { EmbedParentMessage } from "./embed-parent-message";
import { SignerVerificationScreen } from "./signer-verification-screen";
import { SigningStateScreen } from "./signing-state-screen";
import {
  SigningLiveShell,
  type ProviderSignatureProblem,
} from "./signing-live-shell";

type SigningUnavailableState =
  "already-signed" | "completed" | "declined" | "error" | "expired" | "voided";

type SigningShellProps = {
  /**
   * Set on an embedded signing page: the site framing it, which is told
   * when the signer signs or declines, or why the page cannot be used.
   */
  embedOrigin?: string | null;
  initialState?: SigningUnavailableState;
  /** The language of the screen shown when the link cannot be used. */
  language?: SignerLanguage;
  record?: SigningPayload;
  /** Set when the signer came back from a signing provider without signing. */
  signatureProblem?: ProviderSignatureProblem | null;
  token: string;
  verification?: SigningVerificationState;
};

type CommonMessages = ReturnType<typeof signerMessages<"common">>;

function tokenStateCopy(
  m: CommonMessages,
): Record<SigningUnavailableState, { description: string; title: string }> {
  return {
    error: {
      title: m.stateErrorTitle,
      description: m.stateErrorDescription,
    },
    expired: {
      title: m.stateExpiredTitle,
      description: m.stateExpiredDescription,
    },
    "already-signed": {
      title: m.stateAlreadySignedTitle,
      description: m.stateAlreadySignedDescription,
    },
    completed: {
      title: m.stateCompletedTitle,
      description: m.stateCompletedDescription,
    },
    voided: {
      title: m.stateVoidedTitle,
      description: m.stateVoidedDescription,
    },
    declined: {
      title: m.stateDeclinedTitle,
      description: m.stateDeclinedDescription,
    },
  };
}

export function SigningShell({
  embedOrigin = null,
  initialState,
  language = "en",
  record,
  signatureProblem,
  token,
  verification,
}: SigningShellProps) {
  if (record) {
    return (
      <SigningLiveShell
        embedOrigin={embedOrigin}
        record={record}
        signatureProblem={signatureProblem}
      />
    );
  }

  if (verification) {
    return <SignerVerificationScreen state={verification} token={token} />;
  }

  const state = initialState ?? "error";
  const m = signerMessages("common", language);
  const tokenState = tokenStateCopy(m)[state];

  return (
    <>
      {embedOrigin ? (
        <EmbedParentMessage
          message={{ state, type: "signudoc:error" }}
          origin={embedOrigin}
        />
      ) : null}
      <SigningStateScreen
        description={
          embedOrigin && state === "expired"
            ? m.stateExpiredEmbeddedDescription
            : tokenState.description
        }
        language={language}
        title={tokenState.title}
      />
    </>
  );
}
