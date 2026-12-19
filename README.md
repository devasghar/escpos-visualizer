# ESC/POS Visual Debug Server

A drop-in replacement for a fake-printer endpoint. Instead of dumping raw bytes, ESC/POS Visualizer parses the incoming ESC/POS byte stream, saves the original print job, and generates an HTML receipt preview alongside a command-by-command diagnostic log.

Use it to inspect what your POS application sends without connecting a physical thermal printer.

> **Important:** This is a debugging and visualization tool, not a full printer emulator. The browser preview approximates receipt layout. Some commands are represented as placeholders or diagnostics rather than reproduced as physical printer output.

## Features

- **Drop-in HTTP endpoint:** accepts the familiar `POST /print` JSON contract with `{ "printers": ..., "data": "..." }`, where `data` is base64-encoded ESC/POS bytes.
- **Receipt preview:** renders text, alignment, bold, underline, character scaling, line feeds, cut markers, and captured monochrome images.
- **Command diagnostics:** displays recognized commands, byte offsets, and human-readable explanations in stream order.
- **Raw job preservation:** saves the original `.bin` file and a `.hex.txt` dump for every accepted job.
- **Barcode and QR inspection:** extracts supported payloads and displays labeled placeholders, so you can inspect the data sent to the printer.
- **58 mm and 80 mm previews:** re-render a saved print job at either paper-width preset without sending it again.
- **Image support:** parses supported `ESC *` and `GS v 0` bitmap data and embeds captured image pixels in the preview.
- **CP437 text decoding:** decodes high bytes using IBM CP437, including common accented and box-drawing characters.
- **HTTP or HTTPS:** uses local certificate files when available and otherwise starts over HTTP.
- **Docker-friendly:** run with Node 22 in a container without installing Node locally.

## Run it

### Node (local)

```bash
npm install
node server.mjs
```

### Docker (no local Node install needed)

```bash
docker run --rm -p 3001:3001 \\
  -v "$(pwd):/app" -w /app \\
  node:22 sh -c "npm install && node server.mjs"
```

If dependencies are already installed (`node_modules` present), you can skip the install step:

```bash
docker run --rm -p 3001:3001 \\
  -v "$(pwd):/app" -w /app \\
  node:22 sh -c "node server.mjs"
```

The server listens on port `3001` by default and binds to `0.0.0.0`. The Docker command maps that container port to port `3001` on your host.

## Send a print job

The endpoint keeps the existing fake-printer-style request contract:

`POST http://localhost:3001/print`

```bash
curl -X POST http://localhost:3001/print \\
  -H 'Content-Type: application/json' \\
  -d '{"printers":[],"data":"<BASE64_ESC_POS_BYTES>"}'
```

- `printers`: accepted for compatibility with the existing client contract; it is logged but does not select or communicate with a physical printer.
- `data`: required base64-encoded ESC/POS byte stream.

A successful response has this shape:

```json
{
  "success": true,
  "bytes": 123,
  "commands": 12,
  "file": "TIMESTAMP.bin",
  "preview": "http://localhost:3001/receipts/TIMESTAMP.html"
}
```

The values above are illustrative. Open the returned `preview` URL to inspect the receipt and command log.

## Supported ESC/POS commands

The parser in `escpos-parser.mjs` recognizes the following command families. Support means the command is parsed and logged; it does not necessarily mean the physical printer effect is fully emulated.

| Command | Behaviour in the visualizer |
|---|---|
| `LF` (`0x0A`) | Flushes the current text line. |
| `CR` (`0x0D`) | Ignored. |
| `ESC @` | Resets style state and alignment. |
| `ESC ! n` | Applies supported print-mode flags, including bold, double width, double height, and underline. |
| `ESC E n` | Enables or disables bold. |
| `ESC - n` | Sets underline mode. |
| `ESC a n` | Sets left, center, or right alignment. |
| `ESC d n` | Feeds/flushes the requested number of lines. |
| `ESC J n` | Flushes the current line and logs the dot-feed amount; exact physical feed is not simulated. |
| `ESC p ...` | Logs a cash-drawer pulse command; no hardware is activated. |
| `ESC t n` | Logs the selected character table; arbitrary code-page switching is not implemented. |
| `ESC M n` | Logs the selected font; distinct printer fonts are not rendered. |
| `ESC 3 n`, `ESC 2` | Logs line-spacing selection. |
| `ESC i`, `ESC m` | Adds a paper-cut marker. |
| `ESC * ...` | Parses supported legacy column-format bit images. |
| `GS ! n` | Applies character width and height scaling. |
| `GS V ...` | Adds a paper-cut marker for recognized modes. |
| `GS v 0 ...` | Parses supported raster bit-image data. |
| `GS k ...` | Parses supported legacy barcode payloads and identifies known symbologies. |
| `GS ( k ...` | Parses supported 2D-code data-store commands, including QR payloads. |
| `FS p n m` | Adds a placeholder for a logo stored in printer flash memory. |
| `FS q ...` | Logs a nonvolatile image definition/upload command; full image-upload parsing is not implemented. |
| `TAB` (`0x09`) | Adds a tab character. |

Unknown or unsupported sequences are handled on a best-effort basis and may be logged as unrecognized. This is not complete ESC/POS or vendor-command coverage.

### Text and character encoding

Receipt text is rendered using a monospaced browser font. The parser maintains formatting state for bold, underline, width scaling, height scaling, and alignment.

`cp437.mjs` decodes high bytes (`0x80`–`0xFF`) using IBM CP437. Although `ESC t n` is logged, the current implementation does not dynamically switch among arbitrary printer code pages.

### Barcodes and QR codes

The parser recognizes legacy `GS k` barcode commands and maps supported mode values to names such as UPC-A, UPC-E, EAN13, EAN8, CODE39, ITF, CODABAR, CODE93, and CODE128.

Supported `GS ( k` data-store commands can expose QR/2D-code payloads.

**The preview displays labeled placeholders and decoded payload text. It does not generate scannable barcode or QR graphics, or validate the payload.**

### Images and logos

The visualizer parses supported:

- `ESC *` legacy bit-image data (including supported 8-dot and 24-dot column modes).
- `GS v 0` raster bit-image data.

Captured monochrome image data is converted to PNG and embedded in the HTML preview. Compatible consecutive image bands can be merged to reconstruct taller images.

Logo commands that refer to graphics already stored in printer flash memory can only be shown as placeholders because their pixel data is not present in the print job. Full `FS q` nonvolatile image upload parsing is not implemented.

## Saved print-job files

Each accepted print job is saved under `./receipts/`:

| File | Description |
|---|---|
| `<timestamp>.bin` | Original decoded ESC/POS bytes. |
| `<timestamp>.hex.txt` | Hexadecimal dump of the original bytes. |
| `<timestamp>.html` | Generated HTML receipt preview. |

The preview links to the binary and hex artifacts. The `/receipts` directory is served as static content.

Keep in mind that receipt files may contain customer and business information. The current implementation does not automatically expire or delete old jobs.

## HTTP endpoints

### `POST /print`

Accepts a JSON print job, decodes the base64 data, saves the artifacts, parses the command stream, and generates an HTML preview.

- Content type: `application/json`
- Body: `{ "printers": ..., "data": "..." }`
- JSON body limit: 50 MB
- Optional query: `?width=58`
- Default preview width: 80 mm

Success returns JSON with `success`, `bytes`, `commands`, `file`, and `preview`.

### `GET /render/:timestamp`

Re-parses a previously saved `.bin` file and returns a fresh HTML preview.

```text
GET /render/TIMESTAMP?width=58
```

- `width=58`: use the 58 mm preview preset.
- Other values or no width: use the 80 mm preset.
- Returns `404` if the saved binary file does not exist.

Use this endpoint to compare paper-width layouts without resubmitting the job.

### `GET /receipts/*`

Serves saved receipt artifacts, including HTML previews, binary files, and hexadecimal dumps.

## Configuration

The server supports these environment variables:

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3001` | Listening port. |
| `HOST` | `0.0.0.0` | Listening interface. |
| `SSL_CERT_FILE` | `./certs/cert.pem` | TLS certificate path. |
| `SSL_KEY_FILE` | `./certs/key.pem` | TLS private-key path. |

### HTTPS and local certificates

If both the configured certificate and key files exist, the server starts with HTTPS. If either is missing, it falls back to HTTP.

The repository includes `generate-certificate.sh` and a `certs/` directory for local certificate setup. The documented mkcert workflow is:

```bash
mkcert -install
mkcert -cert-file certs/cert.pem -key-file certs/key.pem \\
  localhost 127.0.0.1 ::1 <LAN_IP>
```

Replace `<LAN_IP>` with the address clients use to reach the server. Ensure the certificate includes the relevant hostnames/IP addresses.

At startup, the server reports the selected protocol and detected non-internal IPv4 LAN addresses.

### CORS

The current server allows any origin (`*`), `GET`, `POST`, and `OPTIONS`, and the `Content-Type` request header. This is convenient for local development but is not an access-control policy for an untrusted network.

## Use the parser directly

The parser can also be imported for isolated tests or integrations:

```js
import { parseEscPos } from "./escpos-parser.mjs";

const { lines, log } = parseEscPos(buffer);
```

`buffer` must be a Node.js `Buffer` containing raw ESC/POS bytes.

The result contains:

- `lines`: structured receipt elements intended for rendering.
- `log`: sequential command diagnostics, including byte offsets and human-readable details.

Other implementation modules:

| Module | Responsibility |
|---|---|
| `escpos-parser.mjs` | ESC/POS parser and structured receipt output. |
| `cp437.mjs` | CP437 byte decoding. |
| `png-encoder.mjs` | Monochrome bitmap-to-PNG data URI encoding. |
| `server.mjs` | HTTP routes, persistence, HTML rendering, and server startup. |

## Testing and debugging

You can test the parser without a physical printer driver:

1. Build a `Buffer` containing the ESC/POS bytes you want to test.
2. Call `parseEscPos(buffer)`.
3. Inspect `lines` to verify the structured receipt output.
4. Inspect `log` to verify command recognition and byte offsets.
5. Use a saved `.bin` file as a reproducible fixture when investigating a real POS print job.

Example test pattern:

```js
import { readFile } from "node:fs/promises";
import { parseEscPos } from "./escpos-parser.mjs";

const buffer = await readFile("./receipts/example.bin");
const { lines, log } = parseEscPos(buffer);

console.dir(lines, { depth: null });
console.table(log);
```

> There is no complete automated test suite included by the example above. Check `package.json` and the repository's current test files for the test commands actually available in your checkout.

When debugging a receipt:

1. Open the returned preview.
2. Find the relevant command in the log.
3. Note its byte offset and decoded detail.
4. Inspect the `.hex.txt` dump around that offset.
5. Reproduce the smallest failing byte sequence in a parser test.

## Limitations

ESC/POS Visualizer is designed for development diagnostics. It does **not**:

- Connect to or print through a physical thermal printer.
- Emulate printer firmware or guarantee pixel-perfect physical output.
- Open a cash drawer or perform other hardware actions.
- Render scannable barcode or QR-code graphics.
- Reconstruct the pixels of printer-flash-stored logos when the print job only references them.
- Fully parse all ESC/POS commands, vendor extensions, or nonvolatile image upload formats.
- Dynamically switch to every code page selected by `ESC t`.
- Reproduce exact printer font metrics, paper feed distance, margins, cutting mechanics, or dot-level output.
- Authenticate clients or provide user accounts, job management, or automatic artifact retention.

## Security notes

This server is intended for local development and trusted debugging environments. Before exposing it to an untrusted network:

- Restrict access using a firewall, VPN, or reverse proxy.
- Add authentication and authorization.
- Replace wildcard CORS with an explicit origin allowlist.
- Use HTTPS across untrusted networks.
- Protect the `/receipts` static directory because it exposes saved receipt artifacts.
- Establish a cleanup/retention policy for stored print jobs.
- Review request validation, file handling, and payload limits for your deployment.

## License

See the repository's `LICENSE` file, if present.
