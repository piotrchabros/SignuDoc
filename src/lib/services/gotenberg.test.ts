import assert from "node:assert/strict";
import { test } from "node:test";

import type { GotenbergConfig } from "../document-integrations.ts";
import { MAX_UPLOAD_SIZE_BYTES } from "../types/domain.ts";
import { convertToPdfWithGotenberg, GotenbergError } from "./gotenberg.ts";

const CONFIG: GotenbergConfig = {
  password: null,
  timeoutMs: 5_000,
  url: "http://gotenberg.test",
  username: null,
};

const PDF = new TextEncoder().encode("%PDF-1.7\n%stand-in\n");
const DOCX = { body: new Uint8Array([0x50, 0x4b, 3, 4]), filename: "NDA.docx" };

type Call = { init: RequestInit | undefined; url: string };

function stubFetch(
  respond: (call: Call) => Promise<Response> | Response,
): typeof fetch & { calls: Call[] } {
  const calls: Call[] = [];
  const impl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { init, url: String(input) };

    calls.push(call);

    return respond(call);
  };

  return Object.assign(impl as typeof fetch, { calls });
}

function isKind(kind: GotenbergError["kind"]) {
  return (error: unknown) =>
    error instanceof GotenbergError && error.kind === kind;
}

test("posts the file to the LibreOffice route and returns the PDF", async () => {
  const fetchImpl = stubFetch(() => new Response(PDF, { status: 200 }));

  const pdf = await convertToPdfWithGotenberg(DOCX, CONFIG, fetchImpl);

  assert.deepEqual(pdf, PDF);
  assert.equal(fetchImpl.calls.length, 1);

  const [call] = fetchImpl.calls;

  assert.equal(call?.url, "http://gotenberg.test/forms/libreoffice/convert");
  assert.equal(call?.init?.method, "POST");
  assert.equal(new Headers(call?.init?.headers).has("authorization"), false);

  const form = call?.init?.body;

  assert.ok(form instanceof FormData);
  assert.equal(form.get("exportFormFields"), "false");

  const file = form.get("files");

  assert.ok(file instanceof File);
  assert.equal(file.name, "NDA.docx");
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), DOCX.body);
});

test("sends Basic auth when a username is set", async () => {
  const fetchImpl = stubFetch(() => new Response(PDF));

  await convertToPdfWithGotenberg(
    DOCX,
    { ...CONFIG, password: "s3cret", username: "signudoc" },
    fetchImpl,
  );

  assert.equal(
    new Headers(fetchImpl.calls[0]?.init?.headers).get("authorization"),
    `Basic ${Buffer.from("signudoc:s3cret").toString("base64")}`,
  );
});

test("a server that doesn't answer in time is a timeout", async () => {
  const fetchImpl = stubFetch(
    ({ init }) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason);
        });
      }),
  );

  await assert.rejects(
    convertToPdfWithGotenberg(DOCX, { ...CONFIG, timeoutMs: 20 }, fetchImpl),
    isKind("timeout"),
  );
});

test("an unreachable server is unavailable", async () => {
  const fetchImpl = stubFetch(() => {
    throw new TypeError("fetch failed");
  });

  await assert.rejects(
    convertToPdfWithGotenberg(DOCX, CONFIG, fetchImpl),
    isKind("unavailable"),
  );
});

test("error statuses map to what went wrong", async () => {
  const expectations: [number, GotenbergError["kind"]][] = [
    [400, "rejected"],
    [500, "rejected"],
    [401, "unavailable"],
    [404, "unavailable"],
    [502, "unavailable"],
    [503, "timeout"],
    [413, "too_large"],
  ];

  for (const [status, kind] of expectations) {
    const fetchImpl = stubFetch(() => new Response("nope", { status }));

    await assert.rejects(
      convertToPdfWithGotenberg(DOCX, CONFIG, fetchImpl),
      isKind(kind),
      `HTTP ${String(status)}`,
    );
  }
});

test("output that isn't a PDF is rejected", async () => {
  const fetchImpl = stubFetch(() => new Response("<html>oops</html>"));

  await assert.rejects(
    convertToPdfWithGotenberg(DOCX, CONFIG, fetchImpl),
    isKind("rejected"),
  );
});

test("output over the upload limit is too large, announced or not", async () => {
  const oversize = new Uint8Array(MAX_UPLOAD_SIZE_BYTES + 1);

  oversize.set(PDF);

  const streamed = stubFetch(
    () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(oversize);
            controller.close();
          },
        }),
      ),
  );

  await assert.rejects(
    convertToPdfWithGotenberg(DOCX, CONFIG, streamed),
    isKind("too_large"),
  );

  const announced = stubFetch(
    () =>
      new Response(PDF, {
        headers: { "content-length": String(MAX_UPLOAD_SIZE_BYTES + 1) },
      }),
  );

  await assert.rejects(
    convertToPdfWithGotenberg(DOCX, CONFIG, announced),
    isKind("too_large"),
  );
});
