import assert from "node:assert/strict";
import { test } from "node:test";

import {
  downloadDriveFile,
  GOOGLE_DOC_MIME,
  GoogleDriveImportError,
} from "./google-drive.ts";
import { MAX_UPLOAD_SIZE_BYTES } from "../types/domain.ts";

const ACCESS_TOKEN = "ya29.secret-access-token-value";
const CLIENT_ID = "1234567890-abc.apps.googleusercontent.com";
const FILE_ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz_-012";
const BASE_URL = "https://drive.test";
const TOKEN_INFO_URL = "https://oauth.test/tokeninfo";
const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n%%EOF\n");

type RecordedRequest = {
  body: string | null;
  headers: Headers;
  method: string;
  url: string;
};

type Scenario = {
  content?: () => Response;
  metadata?: () => Response;
  tokenInfo?: () => Response;
};

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json" },
    status,
  });
}

function validTokenInfo(): Response {
  return json({
    aud: CLIENT_ID,
    azp: CLIENT_ID,
    expires_in: "3599",
    scope: `openid ${DRIVE_FILE_SCOPE}`,
  });
}

function pdfMetadata(): Response {
  return json({
    id: FILE_ID,
    mimeType: "application/pdf",
    name: "Contract",
    size: String(PDF_BYTES.byteLength),
  });
}

function pdfContent(): Response {
  return new Response(PDF_BYTES, { status: 200 });
}

function stubFetch(scenario: Scenario) {
  const requests: RecordedRequest[] = [];

  const fetchStub = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = String(input);
    const body = init?.body ? String(init.body) : null;
    requests.push({
      body,
      headers: new Headers(init?.headers),
      method: init?.method ?? "GET",
      url,
    });

    if (url.startsWith(TOKEN_INFO_URL)) {
      return (scenario.tokenInfo ?? validTokenInfo)();
    }

    if (url.includes("fields=")) {
      return (scenario.metadata ?? pdfMetadata)();
    }

    return (scenario.content ?? pdfContent)();
  }) as typeof fetch;

  return { fetch: fetchStub, requests };
}

function download(
  scenario: Scenario,
  overrides: { allowWord?: boolean; fileId?: string } = {},
) {
  const stub = stubFetch(scenario);
  const promise = downloadDriveFile(
    {
      accessToken: ACCESS_TOKEN,
      allowWord: overrides.allowWord ?? false,
      clientId: CLIENT_ID,
      fileId: overrides.fileId ?? FILE_ID,
    },
    { baseUrl: BASE_URL, fetch: stub.fetch, tokenInfoUrl: TOKEN_INFO_URL },
  );

  return { promise, requests: stub.requests };
}

async function rejectsWith(
  promise: Promise<unknown>,
  statusCode: number,
): Promise<GoogleDriveImportError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof GoogleDriveImportError);
    assert.equal(error.statusCode, statusCode);
    assert.ok(!error.message.includes(ACCESS_TOKEN));
    assert.ok(!String(error.stack).includes(ACCESS_TOKEN));
    return error;
  }

  assert.fail(`expected a ${statusCode} error`);
}

// A body that keeps producing chunks without a content-length header.
function endlessStream(): Response {
  const chunk = new Uint8Array(1024 * 1024);
  let sent = 0;

  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += chunk.byteLength;
        controller.enqueue(chunk);

        if (sent > MAX_UPLOAD_SIZE_BYTES * 2) {
          controller.close();
        }
      },
    }),
    { status: 200 },
  );
}

test("a PDF is checked with tokeninfo and downloaded with alt=media", async () => {
  const { promise, requests } = download({});
  const result = await promise;

  assert.deepEqual(result.body, PDF_BYTES);
  assert.equal(result.contentType, "application/pdf");
  assert.equal(result.driveMimeType, "application/pdf");
  assert.equal(result.filename, "Contract.pdf");

  assert.equal(requests.length, 3);
  const [tokenInfo, metadata, content] = requests;

  assert.equal(tokenInfo.method, "POST");
  assert.equal(tokenInfo.url, TOKEN_INFO_URL);
  assert.equal(
    new URLSearchParams(tokenInfo.body ?? "").get("access_token"),
    ACCESS_TOKEN,
  );
  assert.equal(
    metadata.url,
    `${BASE_URL}/drive/v3/files/${FILE_ID}?fields=id,name,mimeType,size&supportsAllDrives=true`,
  );
  assert.equal(
    content.url,
    `${BASE_URL}/drive/v3/files/${FILE_ID}?alt=media&supportsAllDrives=true`,
  );

  for (const request of [metadata, content]) {
    assert.equal(
      request.headers.get("authorization"),
      `Bearer ${ACCESS_TOKEN}`,
    );
  }

  for (const request of requests) {
    assert.ok(!request.url.includes(ACCESS_TOKEN));
  }
});

test("a Google Doc is exported to PDF and named <name>.pdf", async () => {
  const { promise, requests } = download({
    metadata: () =>
      json({ id: FILE_ID, mimeType: GOOGLE_DOC_MIME, name: "Offer letter" }),
  });
  const result = await promise;

  assert.equal(
    requests[2].url,
    `${BASE_URL}/drive/v3/files/${FILE_ID}/export?mimeType=application%2Fpdf`,
  );
  assert.equal(result.contentType, "application/pdf");
  assert.equal(result.driveMimeType, GOOGLE_DOC_MIME);
  assert.equal(result.filename, "Offer letter.pdf");
});

test("a Word file is accepted only when Word conversion is on", async () => {
  const wordMime =
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const metadata = () =>
    json({ id: FILE_ID, mimeType: wordMime, name: "NDA", size: "100" });

  await rejectsWith(download({ metadata }).promise, 400);

  const result = await download({ metadata }, { allowWord: true }).promise;

  assert.equal(result.contentType, wordMime);
  assert.equal(result.filename, "NDA.docx");
});

test("filenames are cleaned and keep a matching extension", async () => {
  const result = await download(
    {
      metadata: () =>
        json({
          mimeType: "application/msword",
          name: '../a/b:"c".DOC',
          size: "1",
        }),
    },
    { allowWord: true },
  ).promise;

  assert.equal(result.filename, "a b c .DOC");

  const unnamed = await download({
    metadata: () =>
      json({ mimeType: "application/pdf", name: "  ", size: "1" }),
  }).promise;

  assert.equal(unnamed.filename, "document.pdf");
});

test("a file id outside the Drive pattern is refused before any request", async () => {
  const { promise, requests } = download({}, { fileId: "../../etc/passwd" });

  await rejectsWith(promise, 400);
  assert.equal(requests.length, 0);
});

test("a token issued to another app is refused", async () => {
  const { promise, requests } = download({
    tokenInfo: () =>
      json({
        aud: "other.apps.googleusercontent.com",
        azp: "other.apps.googleusercontent.com",
        scope: DRIVE_FILE_SCOPE,
      }),
  });

  await rejectsWith(promise, 403);
  assert.equal(requests.length, 1);
});

test("a token without the drive.file scope is refused", async () => {
  await rejectsWith(
    download({
      tokenInfo: () =>
        json({ aud: CLIENT_ID, azp: CLIENT_ID, scope: "openid email" }),
    }).promise,
    403,
  );
});

test("a token Google rejects is refused", async () => {
  await rejectsWith(
    download({
      tokenInfo: () =>
        json({ error: "invalid_token", error_description: ACCESS_TOKEN }, 400),
    }).promise,
    403,
  );
});

test("a file type other than PDF, Google Doc or Word is refused", async () => {
  await rejectsWith(
    download({
      metadata: () =>
        json({ mimeType: "image/png", name: "scan.png", size: "100" }),
    }).promise,
    400,
  );
});

test("a file Drive says is too big is refused before downloading", async () => {
  const { promise, requests } = download({
    metadata: () =>
      json({
        mimeType: "application/pdf",
        name: "big.pdf",
        size: String(MAX_UPLOAD_SIZE_BYTES + 1),
      }),
  });

  await rejectsWith(promise, 413);
  assert.equal(requests.length, 2);
});

test("a download larger than the limit is cut off", async () => {
  await rejectsWith(download({ content: endlessStream }).promise, 413);
});

test("a file gone from Drive is a 404", async () => {
  await rejectsWith(
    download({ metadata: () => json({ error: "notFound" }, 404) }).promise,
    404,
  );
  await rejectsWith(
    download({ content: () => json({ error: "forbidden" }, 403) }).promise,
    404,
  );
});

test("Drive failures and network errors are a 502", async () => {
  await rejectsWith(
    download({ metadata: () => json({ error: "backend" }, 500) }).promise,
    502,
  );
  await rejectsWith(
    download({
      content: () => {
        throw new TypeError(`fetch failed for ${ACCESS_TOKEN}`);
      },
    }).promise,
    502,
  );
  await rejectsWith(download({ tokenInfo: () => json({}, 503) }).promise, 502);
});
