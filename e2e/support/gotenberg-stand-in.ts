// A stand-in for Gotenberg, for the end-to-end test: it "converts" any
// uploaded document into a sample PDF with one page per uploaded file. The
// app under test is pointed at it with GOTENBERG_URL. Runs until stopped.

import { createServer } from "node:http";

import { PDFDocument, StandardFonts } from "pdf-lib";

const port = Number(process.env.E2E_GOTENBERG_PORT ?? 3102);

async function convertedPdf(pageCount: number): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);

  for (let index = 1; index <= pageCount; index++) {
    const page = document.addPage([612, 792]);

    page.drawText(`Converted document, page ${String(index)}`, {
      font,
      size: 18,
      x: 72,
      y: 700,
    });
    page.drawText("Signature: ______________________", {
      font,
      size: 12,
      x: 72,
      y: 200,
    });
  }

  return document.save();
}

async function readBody(request: AsyncIterable<Buffer>): Promise<Buffer> {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

const server = createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");

    if (request.method === "GET" && url.pathname === "/health") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ status: "up" }));

      return;
    }

    if (
      request.method === "POST" &&
      url.pathname === "/forms/libreoffice/convert"
    ) {
      const body = (await readBody(request)).toString("latin1");
      const files = body.match(/name="files"/g)?.length ?? 0;
      const pdf = await convertedPdf(Math.max(files, 1));

      response.writeHead(200, { "content-type": "application/pdf" });
      response.end(Buffer.from(pdf));

      return;
    }

    response.writeHead(404);
    response.end();
  })().catch(() => {
    response.writeHead(500);
    response.end();
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`[gotenberg stand-in] listening on 127.0.0.1:${String(port)}`);
});

function stop() {
  server.close(() => process.exit(0));
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
