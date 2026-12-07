"use client";

import { ShieldCheckIcon } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { Brand } from "@/components/layout/brand";
import { PublicLegalFooter } from "@/components/layout/public-legal-links";
import { FieldShell, ShellButton } from "@/components/shared/form-shell";
import { parseSignerLanguage, type SignerLanguage } from "@/lib/i18n/languages";
import { signerMessages } from "@/lib/i18n/signer-messages";
import type { SigningVerificationState } from "@/lib/schemas/signing";

type Method = SigningVerificationState["required"][number];

type VerificationMessages = ReturnType<typeof signerMessages<"verification">>;

function methodCopy(
  m: VerificationMessages,
): Record<Method, { helper: string; label: string }> {
  return {
    access_code: { helper: m.accessCodeHelper, label: m.accessCodeLabel },
    account: { helper: m.passwordHelper, label: m.passwordLabel },
    email_code: { helper: m.emailCodeHelper, label: m.emailCodeLabel },
  };
}

// Server messages the Polish page knows how to say itself.
const KNOWN_SERVER_ERRORS = [
  "codeExpired",
  "codeWrong",
  "enterCode",
  "tooManyAccessCodes",
] as const;

/**
 * Server messages are English. In another language a known message or
 * status gets translated text; anything else gets `otherwise`.
 */
function describeServerError(
  language: SignerLanguage,
  m: VerificationMessages,
  status: number,
  message: string | undefined,
  fallback: string,
  otherwise: string,
) {
  if (language === "en") {
    return message ?? fallback;
  }

  const english = signerMessages("verification", "en");
  const known = KNOWN_SERVER_ERRORS.find((key) => english[key] === message);

  if (known) {
    return m[known];
  }

  if (status === 429) {
    return m.tooManyAttempts;
  }

  return status >= 500 ? fallback : otherwise;
}

export function SignerVerificationScreen({
  state,
  token,
}: {
  state: SigningVerificationState;
  token: string;
}) {
  const language = parseSignerLanguage(state.language);
  const m = signerMessages("verification", language);
  const method = state.pending[0]!;
  const [code, setCode] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    state.emailCodeSentAt && method === "email_code"
      ? m.codeSent(state.maskedEmail)
      : null,
  );
  const [isChecking, setIsChecking] = useState(false);
  const [isSending, setIsSending] = useState(false);
  // When the server will send another code, after it says the last one is
  // still in its resend cooldown, and the whole seconds left until then.
  // The seconds come from the clock, not from counting ticks, because a
  // hidden tab (the signer checking their email) can pause its timers.
  const [resendAt, setResendAt] = useState<number | null>(null);
  const [resendWait, setResendWait] = useState(0);
  const base = `/api/signing/${encodeURIComponent(token)}`;

  async function sendCode() {
    setIsSending(true);
    setError(null);

    try {
      const response = await fetch(`${base}/verify/email-code`, {
        method: "POST",
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        maskedEmail?: string;
        retryAfterSeconds?: number;
        sent?: boolean;
      } | null;

      if (!response.ok) {
        setError(
          describeServerError(
            language,
            m,
            response.status,
            payload?.error,
            m.sendFailed,
            m.sendFailed,
          ),
        );
        return;
      }

      const maskedEmail = payload?.maskedEmail ?? state.maskedEmail;

      if (payload?.sent === false) {
        setNotice(m.codeAlreadySent(maskedEmail));
        const seconds = Math.max(1, Math.ceil(payload.retryAfterSeconds ?? 60));

        setResendAt(Date.now() + seconds * 1000);
        setResendWait(seconds);
        return;
      }

      setNotice(notice ? m.newCodeSent(maskedEmail) : m.codeSent(maskedEmail));
    } catch {
      setError(m.sendFailed);
    } finally {
      setIsSending(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsChecking(true);
    setError(null);

    try {
      const response = await fetch(`${base}/verify`, {
        body: JSON.stringify(
          method === "account"
            ? { email, method, password: code }
            : { code, method },
        ),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;

      if (!response.ok) {
        setError(
          describeServerError(
            language,
            m,
            response.status,
            payload?.error,
            m.checkFailed,
            m.checkRejected,
          ),
        );
        return;
      }

      // The page reads the new cookie and shows the next check or the
      // document.
      window.location.reload();
    } catch {
      setError(m.checkFailed);
    } finally {
      setIsChecking(false);
    }
  }

  useEffect(() => {
    if (resendAt === null) {
      return;
    }

    const until = resendAt;

    function tick() {
      const seconds = Math.ceil((until - Date.now()) / 1000);

      if (seconds > 0) {
        setResendWait(seconds);
        return;
      }

      setResendAt(null);
      setResendWait(0);
      setNotice(m.codeResendReady(state.maskedEmail));
    }

    const timer = window.setInterval(tick, 1000);

    document.addEventListener("visibilitychange", tick);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [m, resendAt, state.maskedEmail]);

  const copy = methodCopy(m)[method];
  const step = state.required.indexOf(method) + 1;

  return (
    <div className="flex min-h-screen flex-col" lang={language}>
      <header>
        <div className="page-width flex items-center py-4">
          <Brand href="/" />
        </div>
      </header>
      <main className="page-width flex flex-1 items-center justify-center py-10">
        <section
          className="panel w-full max-w-[560px] px-6 py-10 sm:px-10 sm:py-12"
          data-animate="enter"
        >
          <span
            aria-hidden="true"
            className="inline-flex size-14 items-center justify-center rounded-2xl bg-(--accent-soft) text-(--accent)"
          >
            <ShieldCheckIcon className="size-6" strokeWidth={2.2} />
          </span>
          <h1 className="mt-6 text-[clamp(1.625rem,4vw,2rem)] font-extrabold leading-tight tracking-[-0.03em] text-(--fg)">
            {m.title}
          </h1>
          <p className="mt-3 text-base leading-7 text-(--secondary)">
            {m.intro(state.senderName, state.envelopeTitle)}
            {state.required.length > 1
              ? m.step(step, state.required.length)
              : ""}
          </p>
          <form className="mt-8 grid gap-5" onSubmit={handleSubmit}>
            {method === "account" ? (
              <FieldShell
                autoComplete="username"
                helper={m.emailHelper(state.maskedEmail)}
                label={m.emailLabel}
                name="signer-email"
                onChange={(event) => setEmail(event.target.value)}
                readOnly={false}
                type="email"
                value={email}
              />
            ) : null}
            <FieldShell
              autoComplete={
                method === "account" ? "current-password" : "one-time-code"
              }
              helper={copy.helper}
              label={copy.label}
              name="signer-code"
              onChange={(event) => setCode(event.target.value)}
              readOnly={false}
              type={method === "account" ? "password" : "text"}
              value={code}
            />
            {notice ? (
              <p className="notice notice-accent" role="status">
                {notice}
              </p>
            ) : null}
            {error ? (
              <p className="notice notice-danger" role="alert">
                {error}
              </p>
            ) : null}
            <div className="flex flex-col gap-3 sm:flex-row">
              <ShellButton
                disabled={
                  code.trim().length === 0 ||
                  (method === "account" && email.trim().length === 0)
                }
                loading={isChecking}
                type="submit"
              >
                {m.continue}
              </ShellButton>
              {method === "email_code" ? (
                <ShellButton
                  disabled={resendWait > 0}
                  loading={isSending}
                  onClick={sendCode}
                  variant="secondary"
                >
                  {!notice
                    ? m.emailMeCode
                    : resendWait > 0
                      ? m.resendIn(resendWait)
                      : m.sendNewCode}
                </ShellButton>
              ) : null}
            </div>
          </form>
        </section>
      </main>
      <PublicLegalFooter language={language} />
    </div>
  );
}
