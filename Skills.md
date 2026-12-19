# ESC/POS Visualizer — Agent Skills

> Agent reference for `devasghar/escpos-visualizer`.
> Repository: https://github.com/devasghar/escpos-visualizer
> Branch reviewed: `main`
>
> This document describes capabilities implemented in the repository, not a roadmap.
> Check the source before relying on behaviour that may have changed since this review.

## 1. Purpose

ESC/POS Visualizer is a local fake-printer/debug endpoint for POS applications. It accepts a base64-encoded ESC/POS print job, parses the byte stream, saves the original data, and generates an HTML page containing:

1. A visual receipt preview.
2. A sequential command log with byte offsets and decoded explanations.
3. Links to the original `.bin` file and a hexadecimal text dump.

It is intended to help developers inspect receipt output without connecting a physical thermal printer. It is a debugging/visualization tool, not a printer emulator that reproduces every device-specific behaviour.

## 2. Core capabilities

### 2.1 Accept print jobs through HTTP

- `POST /print` accepts JSON.
- The expected request contract is `{ "printers": ..., "data": "..." }`.
- `data` is base64-encoded ESC/POS bytes.
- The server decodes the base64 payload into a Node.js `Buffer`.
- It records the raw bytes, creates a hex dump, parses the command stream, generates HTML, and returns a JSON result.
- The `printers` field is logged for compatibility with the existing fake-printer endpoint. It does not select or communicate with a physical printer.
- Extra request fields are not interpreted. They are warned about in the server log.

Example:

```bash
curl -X POST http://localhost:3001/print \
  -H 'Content-Type: application/json' \
  -d '{"printers":[],"data":"<BASE64_ESC_POS_BYTES>"}'
```

Successful response shape:

```json
{
  "success": true,
  "bytes": 123,
  "commands": 12,
  "file": "TIMESTAMP.bin",
  "preview": "http://localhost:3001/receipts/TIMESTAMP.html"
}
```

The numeric values and timestamp above are illustrative.

### 2.2 Receipt preview

The HTML preview renders parsed content in receipt order:

- Plain text.
- Left, center, and right alignment.
- Bold text.
- Underlined text.
- Enlarged text, including independent width and height scaling.
- Line breaks and feed operations.
- Cut markers.
- Barcode placeholders with symbology and decoded payload.
- QR-code placeholders with decoded payload.
- Raster/bit-image content when pixel data is present.
- Placeholders for image commands whose pixel data is unavailable.
- Placeholders for printer-flash-stored logo references.

The page presents the receipt and command log side by side. The layout wraps for narrower browser windows.

**Rendering is an approximation.** The preview uses browser HTML/CSS and a monospaced font. It does not reproduce a particular printer's exact font metrics, printable area, dot density, firmware, mechanical feed, or hardware behaviour.

### 2.3 Command diagnostics

The command log is generated in byte-stream order. Each recognized command entry includes:

- Byte offset into the original buffer.
- Command identifier.
- Human-readable explanation.
- Raw hexadecimal bytes for selected unknown/diagnostic cases.

The log makes it possible to correlate a visible receipt effect with the command that caused it.

Unknown ESC/GS/FS sequences are recorded as unrecognized and skipped on a best-effort basis rather than causing the whole parse to fail. This lenient behaviour is deliberate because real POS print streams may contain vendor-specific or otherwise unsupported sequences.

### 2.4 Raw job artifacts

For each accepted print job, the server writes files under `./receipts/`:

- `<timestamp>.bin` — original decoded bytes.
- `<timestamp>.hex.txt` — hexadecimal representation of the bytes.
- `<timestamp>.html` — generated receipt preview.

The preview links directly to the `.bin` and `.hex.txt` artifacts. The `/receipts` directory is served as static content.

Use the binary file when exact byte fidelity matters. Use the hex dump for manual inspection, bug reports, and parser test fixtures.

### 2.5 Re-render a saved job

`GET /render/:timestamp`:

- Finds the saved `<timestamp>.bin`.
- Reads the original bytes.
- Runs the parser again.
- Builds and returns a new HTML preview.
- Accepts `?width=58`; otherwise it uses 80 mm.

This permits changing the paper-width preview without resubmitting the print job.

The existing static HTML file can also be opened directly under `/receipts/`, but that file is the HTML generated at initial submission. Use `/render/:timestamp?width=58` when a newly rendered 58 mm version is required.

## 3. ESC/POS command support

The parser is implemented in `escpos-parser.mjs`. The following table distinguishes commands that affect the preview from commands that are only logged or represented by placeholders.

| Command | Implemented behaviour |
|---|---|
| `LF` (`0x0A`) | Flushes the current text line. |
| `CR` (`0x0D`) | Ignored. |
| `ESC @` | Resets style state and alignment to left. |
| `ESC ! n` | Applies supported print-mode flags: bold, double width, double height, and underline. |
| `ESC E n` | Enables/disables bold. |
| `ESC - n` | Sets underline mode. |
| `ESC a n` | Sets left, center, or right alignment. |
| `ESC d n` | Flushes `n` lines. |
| `ESC J n` | Flushes the current line and logs dot-feed amount; exact physical feed is not simulated. |
| `ESC p m t1 t2` | Logs a cash-drawer pulse command; does not activate hardware. |
| `ESC t n` | Logs the selected character code table. |
| `ESC M n` | Logs the selected font; no distinct font rendering is applied. |
| `ESC 3 n` | Logs line-spacing selection. |
| `ESC 2` | Logs default line-spacing selection. |
| `ESC i` / `ESC m` | Adds a paper-cut marker. |
| `ESC * m nL nH ...` | Parses legacy column-format bit images and converts them to row scanlines. |
| `GS ! n` | Applies character width/height multipliers from the size byte. |
| `GS V m [n]` | Adds a paper-cut marker and accounts for the optional feed parameter for recognized modes. |
| `GS v 0 ...` | Parses raster bit images in row-major format. |
| `GS k ...` | Parses legacy barcodes and identifies supported symbologies. |
| `GS ( k ...` | Parses supported 2D-code data-store commands, including QR payloads; print-symbol command is logged. |
| `FS p n m` | Adds a placeholder for a logo stored in printer flash memory. |
| `FS q ...` | Logs a nonvolatile image definition/upload command; full variable-length image parsing is not implemented. |
| `TAB` (`0x09`) | Adds a tab character to text. |
| Other control bytes below `0x20` | Ignored unless explicitly handled above. |

### 3.1 Text formatting and state

The parser maintains style state for:

- `bold`
- `underline`
- `sizeW` (width multiplier)
- `sizeH` (height multiplier)
- `align` (`left`, `center`, or `right`)

Text is accumulated into runs. Adjacent text with the same style is coalesced into one run; a style change creates a new run. This lets a single printed line contain differently styled segments.

`ESC @` resets style and alignment. The parser's state is a visualization model, not a complete implementation of every ESC/POS printer state register.

### 3.2 Barcode symbologies

The legacy `GS k` parser maps command type values to these names where recognized:

- UPC-A
- UPC-E
- EAN13
- EAN8
- CODE39
- ITF
- CODABAR
- CODE93
- CODE128

The preview shows a symbolic barcode placeholder and the decoded payload. It does **not** generate a standards-compliant barcode graphic or verify payload validity.

The parser handles the NUL-terminated legacy form for mode values `0` through `6`, and the length-prefixed form for higher mode values.

### 3.3 QR and 2D codes

The parser recognizes `GS ( k` blocks:

- Function `0x50` (store data) extracts the payload and adds a QR-code placeholder.
- Function `0x51` (print symbol) is logged as a print-symbol operation.
- Other functions are logged with their function identifiers and raw block bytes.

The preview does not generate a scannable QR image. It shows the decoded data as a labeled placeholder. The parser's data extraction is a diagnostic interpretation of the command stream, not a full implementation of every 2D-code command sequence.

### 3.4 Raster and bit images

Two image command families are supported:

- `ESC *` legacy bit-image data. The parser handles 8-dot and 24-dot column densities, converts column-major bits to row-major scanlines, and produces an image line.
- `GS v 0` raster bit-image data. The parser reads the width in bytes and image height, then splits the row-major payload into scanlines.

The renderer encodes captured monochrome scanlines as PNG data URIs using `png-encoder.mjs`.

For captured pixel data, the preview displays the image (for example, a receipt logo) and its pixel dimensions. Images are scaled down in the preview when wider than the configured display cap; this is a browser presentation choice, not a change to the saved source bytes.

### 3.5 Consecutive image-band merging

The parser can stitch consecutive same-width image bands into one image when they are separated only by a single empty text line (a bare line feed).

This specifically helps with tall logos emitted as multiple 24-dot `ESC *` strips. When merging occurs and no `ESC 3` or `ESC 2` line-spacing command was observed, the parser adds a diagnostic note explaining that the actual printer may show a small gap because its default line spacing may not match the image-band height.

### 3.6 Character decoding

`cp437.mjs` provides IBM CP437 decoding for high bytes (`0x80`–`0xFF`), including accented characters and box-drawing characters commonly used in receipts.

`ESC t n` is logged, but the current implementation does not switch among arbitrary printer code pages based on that value. Do not assume full multi-codepage support.

## 4. Public module interface

### `parseEscPos(buffer)`

Module: `escpos-parser.mjs`

Input:
- A Node.js `Buffer` containing raw ESC/POS bytes.

Output:
- `lines`: structured, render-ready receipt lines.
- `log`: sequential command diagnostics.

Conceptual output structure:

```js
{
  lines: [
    {
      type: "text",
      align: "left",
      runs: [
        {
          text: "Example",
          bold: false,
          underline: 0,
          sizeW: 1,
          sizeH: 1
        }
      ]
    },
    { type: "cut" },
    { type: "barcode", symbology: "CODE128", data: "12345" },
    { type: "qrcode", data: "https://example.com" },
    { type: "image", width: 8, height: 8, rows: [] },
    { type: "nv-image-ref", number: 1 }
  ],
  log: [
    { offset: 0, cmd: "ESC @", detail: "Initialize printer (reset style)" }
  ]
}
```

This is an illustrative shape. Actual image `rows` contain `Buffer` objects, and actual log entries vary by command.

Agents can import the parser directly for isolated tests or integrations:

```js
import { parseEscPos } from "./escpos-parser.mjs";

const { lines, log } = parseEscPos(buffer);
```

### `decodeByte(byte)`

Module: `cp437.mjs`

Decodes an individual byte for receipt text. High bytes use the CP437 mapping; normal printable ASCII bytes are decoded as characters.

### `pngDataUri(width, height, rows)`

Module: `png-encoder.mjs`

Encodes monochrome, one-bit-per-pixel scanlines into a PNG data URI for embedding in the generated HTML preview. This is an internal rendering helper, not an HTTP endpoint.

## 5. HTTP API reference

### `POST /print`

Purpose: submit and persist a print job, parse it, and create a preview.

Request:
- Content type: `application/json`
- Body: JSON with `printers` and base64 string `data`.
- Express JSON body limit: 50 MB.
- Optional query: `?width=58`; default preview width is 80 mm.

Success:
- HTTP 200 with `success`, `bytes`, `commands`, `file`, and `preview`.

Failure:
- HTTP 500 with `{ "success": false, "error": "..." }` for exceptions caught by the route.

### `GET /render/:timestamp`

Purpose: reparse a saved binary job and return a fresh HTML preview.

Query:
- `width=58` selects the 58 mm preview.
- Any other value/default selects 80 mm.

Responses:
- HTTP 200 with HTML when the binary file exists.
- HTTP 404 with `Not found` when it does not.
- HTTP 500 when an exception occurs.

### `GET /receipts/*`

Purpose: static access to saved receipt artifacts in `./receipts/`, including HTML previews, `.bin`, and `.hex.txt` files.

## 6. Runtime, deployment, and configuration

### Requirements

- Node.js runtime with ES module support.
- npm dependencies installed.
- Express `^5.2.1`.
- The PNG encoder uses Node's built-in `zlib`; no external image library is required by the shown implementation.

### Run directly

```bash
npm install
node server.mjs
```

### Run with Docker

Install dependencies inside a temporary Node 22 container:

```bash
docker run --rm -p 3001:3001 \
  -v "$(pwd):/app" -w /app \
  node:22 sh -c "npm install && node server.mjs"
```

If `node_modules` already exists:

```bash
docker run --rm -p 3001:3001 \
  -v "$(pwd):/app" -w /app \
  node:22 sh -c "node server.mjs"
```

The service listens on port 3001 by default and binds to `0.0.0.0`.

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3001` | Listening port. |
| `HOST` | `0.0.0.0` | Listening interface. |
| `SSL_CERT_FILE` | `./certs/cert.pem` | TLS certificate path. |
| `SSL_KEY_FILE` | `./certs/key.pem` | TLS private-key path. |

### HTTPS behaviour

- If both configured certificate and key files exist, the server starts HTTPS.
- If either file is missing, it falls back to HTTP.
- The startup log prints the selected scheme and detected non-internal IPv4 LAN addresses.
- The repository includes `generate-certificate.sh` and a `certs/` directory for local certificate setup.

The README describes a mkcert workflow:

```bash
mkcert -install
mkcert -cert-file certs/cert.pem -key-file certs/key.pem \
  localhost 127.0.0.1 ::1 <LAN_IP>
```

Use a certificate whose subject alternative names cover the hostnames/IP addresses clients actually use.

### CORS

The server currently:
- Allows any origin (`*`).
- Allows `GET`, `POST`, and `OPTIONS`.
- Allows the `Content-Type` request header.
- Responds to preflight `OPTIONS` requests with HTTP 200.

This is convenient for local development but is not a production access-control policy.

## 7. Agent workflows

### Workflow A: inspect a receipt from a POS application

1. Start the visualizer locally or in Docker.
2. Configure the POS application's fake-printer/print-agent destination to `http://localhost:3001/print` (or the appropriate LAN/HTTPS address).
3. Send a normal print job.
4. Read the JSON response and open its `preview` URL.
5. Inspect the rendered receipt and command log together.
6. Download/open the `.bin` or `.hex.txt` artifact when exact bytes need investigation.
7. Record the command offset and decoded command detail when reporting a formatting issue.

### Workflow B: compare 80 mm and 58 mm layouts

1. Submit the print job once.
2. Read its timestamp from the returned `file` name or preview URL.
3. Request `/render/:timestamp?width=58`.
4. Compare the new preview with the default 80 mm preview.
5. Remember that the paper widths are visual approximations; verify final layout on the target printer.

### Workflow C: debug a parser issue

1. Preserve the original `.bin` file.
2. Reproduce the byte sequence with a `Buffer` in a small Node test.
3. Call `parseEscPos(buffer)` directly.
4. Inspect `lines` for the rendering model.
5. Inspect `log` for command offsets, names, and decoded details.
6. Add a regression fixture for the smallest byte sequence that reproduces the issue.
7. Verify that unknown commands do not desynchronize parsing of subsequent commands.

### Workflow D: debug a missing logo

1. Inspect the command log for `ESC *`, `GS v 0`, `FS p`, or `FS q`.
2. If `ESC *` or `GS v 0` carries image bytes, check whether an image appears in the preview.
3. If `FS p` appears, understand that it references an image already stored in printer flash; its pixels are not in the current receipt stream, so the visualizer can only show a placeholder.
4. If `FS q` appears, note that full variable-length NV image upload parsing is not implemented.
5. If the POS application sends logo data in a separate JSON field rather than inside `data`, the current server only warns about extra fields; it does not process that logo field.

## 8. Important limitations and non-capabilities

Agents must not claim the tool does any of the following:

- It does not connect to, control, or print to a physical thermal printer.
- It does not open a cash drawer; `ESC p` is only logged.
- It does not render actual scannable barcode graphics.
- It does not render actual scannable QR-code graphics.
- It does not reconstruct pixel data for logos stored separately in printer flash memory (`FS p`).
- It does not fully parse NV image upload data (`FS q`).
- It does not implement every ESC/POS command or vendor extension.
- It does not fully emulate printer firmware, fonts, code pages, paper feed, cutting mechanics, margins, or dot-level output.
- It does not dynamically switch code pages based on `ESC t`; it logs the selection while text decoding uses the implemented CP437 mapping.
- It does not apply a distinct font when `ESC M` is received.
- It does not simulate exact dot-feed distance for `ESC J`.
- It does not validate barcode or QR payload correctness.
- It does not provide authentication, user accounts, job retention policies, or a job-management UI.
- It does not provide a documented health-check endpoint.
- It does not currently implement a real automated test suite; `npm test` is a placeholder that exits with an error. The README describes a possible parser test pattern, not an included test file.

## 9. Security and operational guidance

The current server is designed for local debugging. Before exposing it beyond a trusted development network:

- Restrict network access with a firewall, reverse proxy, VPN, or equivalent.
- Replace wildcard CORS with an explicit allowlist appropriate to the client.
- Add authentication and authorization if untrusted clients can reach it.
- Use HTTPS when traffic crosses an untrusted network.
- Treat saved `.bin`, `.hex.txt`, and HTML receipt files as potentially sensitive business/customer data.
- Define a retention and cleanup policy for `./receipts/`; the current implementation does not automatically delete old jobs.
- Consider validating the request body and base64 payload before writing files.
- Do not expose the static `/receipts` directory publicly if receipt contents are confidential.
- Review timestamp/path handling and file-serving behaviour before operating in a hostile environment.
- Keep payload-size limits appropriate to the deployment. The current JSON parser limit is 50 MB.

## 10. Source map

| File | Responsibility |
|---|---|
| `server.mjs` | Express server, CORS, JSON body parsing, artifact persistence, HTML rendering, HTTP routes, HTTPS/HTTP startup, LAN address reporting. |
| `escpos-parser.mjs` | ESC/POS byte-stream parser, structured receipt lines, command log, image-band merging. |
| `cp437.mjs` | CP437 high-byte mapping and byte decoding. |
| `png-encoder.mjs` | Monochrome bitmap-to-PNG data URI encoder. |
| `generate-certificate.sh` | Local TLS certificate helper. |
| `docker-compose.yml` | Docker Compose deployment configuration. |
| `package.json` | Node package metadata and Express dependency. |
| `README.md` | Project overview, run instructions, API contract, and high-level supported command list. |

## 11. Guidance for coding agents modifying this repository

When implementing changes:

1. Read the relevant source file before editing. Treat this document as a capability guide, not a substitute for current source.
2. Preserve the existing drop-in `POST /print` request contract unless a deliberate breaking change is requested.
3. Keep parser output structured and renderer-friendly. Add a command's parsed effect to `lines` when it should affect the receipt; add a `log` entry for diagnostic visibility.
4. Preserve byte offsets in command-log entries. Offsets refer to positions in the original input buffer.
5. For unknown commands, prefer safe, explicit logging and carefully reasoned byte advancement. Incorrect command lengths can desynchronize every later command.
6. Add parser regression tests using actual byte buffers. Cover truncated payloads, boundary values, unknown commands, and following commands after the tested command.
7. Keep raw `.bin` persistence byte-for-byte faithful. Do not normalize or rewrite the original print stream.
8. Escape untrusted text before inserting it into generated HTML. The existing renderer escapes text, barcode/QR data, command details, and raw hex output.
9. Keep visual approximation clearly distinguished from physical printer accuracy.
10. Do not claim support for a command merely because it is logged. Confirm whether it changes the rendered output, produces a placeholder, or is diagnostic-only.
11. If adding new environment variables or routes, update this document and the README together.
12. If changing storage, networking, or CORS behaviour, review the security guidance and Docker deployment implications.

## 12. Quick capability checklist

- [x] Accept base64 ESC/POS jobs over HTTP.
- [x] Keep the existing fake-printer-style `{ printers, data }` request contract.
- [x] Save original binary print jobs.
- [x] Save hexadecimal dumps.
- [x] Generate an HTML receipt preview.
- [x] Show command names, offsets, and decoded details.
- [x] Render left/center/right alignment.
- [x] Render bold, underline, and character scaling.
- [x] Parse line feeds and line-feed commands.
- [x] Mark paper cuts.
- [x] Parse legacy barcode payloads and symbology names.
- [x] Extract supported 2D-code/QR payloads.
- [x] Parse `ESC *` and `GS v 0` bitmap data.
- [x] Convert monochrome bitmap data to PNG for preview.
- [x] Merge consecutive compatible image bands.
- [x] Decode CP437 high bytes.
- [x] Represent flash-stored logo references with placeholders.
- [x] Re-render saved jobs at 58 mm or 80 mm.
- [x] Run over HTTP or HTTPS depending on local certificate availability.
- [x] Report LAN IPv4 addresses at startup.
- [ ] Physical printer communication or hardware emulation.
- [ ] Scannable barcode/QR rendering.
- [ ] Full ESC/POS/vendor-command coverage.
- [ ] Full arbitrary code-page switching.
- [ ] Full NV image upload parsing.
- [ ] Authentication and production access control.
- [ ] Automated test suite included in the repository.

---

**Last reviewed:** 2026-12-19  
**Review scope:** public `main` branch source and README available at the repository URL above.
