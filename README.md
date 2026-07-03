# ESC/POS Visual Debug Server

A drop-in replacement for your fake printer endpoint. Instead of dumping raw
bytes, it actually parses the ESC/POS command stream and renders what the
receipt will look like on a real thermal printer — alignment, bold,
double-width/height text, cuts, barcodes, and QR codes.

## Run it

### Node (local)

```bash
npm install
node server.mjs
```

### Docker (no local Node install needed)

```bash
docker run --rm -p 3001:3001 -v "$(pwd):/app" -w /app node:22 sh -c "npm install && node server.mjs"
```

If dependencies are already installed (`node_modules` present), you can skip
the install step:

```bash
docker run --rm -p 3001:3001 -v "$(pwd):/app" -w /app node:22 sh -c "node server.mjs"
```

Same `POST http://localhost:3001/print` contract as before
(`{ printers, data }` with `data` as base64), so your existing client code
doesn't need to change — including when running via Docker, since the
container just binds to the same host port.

## What's different from the original

- **`escpos-parser.mjs`** walks the byte stream and understands the ESC/POS
  commands that real POS software actually sends: `ESC @` (init), `ESC !`
  (print mode / size), `ESC E` (bold), `ESC -` (underline), `ESC a`
  (alignment), `ESC d` / `ESC J` (feed), `GS !` (character size), `GS V`
  (cut), `GS k` (legacy barcodes), `GS ( k` (QR/2D codes), `ESC *` and
  `GS v 0` (bit images), `ESC p` (cash drawer), `ESC t` (codepage). Anything
  it doesn't recognize is logged and skipped rather than silently corrupting
  the rest of the parse.
- **`cp437.mjs`** decodes high bytes (0x80–0xFF) using the CP437 codepage,
  which is what most thermal printers default to — so accented characters
  and box-drawing characters show up correctly instead of as garbage.
- **The HTML preview now shows two things side by side:**
  1. An actual visual receipt — bold text is bold, double-size text is
     bigger, centered/right-aligned text is positioned correctly, barcodes
     and QR codes show as labeled placeholders with their *decoded data*
     (so you can see exactly what string is being encoded), and cuts are
     marked with a scissors line.
  2. A command log table — every recognized command, its byte offset, and
     what it means, so you can pinpoint exactly which command produced
     unexpected output.
- `.bin` and `.hex.txt` are still written for each job if you need the raw
  bytes, linked directly from the preview page.
- `GET /render/:timestamp?width=58` lets you re-render any saved job at
  58mm instead of 80mm without re-sending the print job.

## Testing it without a real printer driver

You can verify the parser/server in isolation — `test-parser.mjs` (not
included here, but the same pattern) builds a buffer of real ESC/POS bytes
and runs it through `parseEscPos()` to check the output before wiring it to
your actual POS client.