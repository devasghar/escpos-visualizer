import { decodeByte } from './cp437.mjs';

const hex = (n) => n.toString(16).padStart(2, '0').toUpperCase();
const hexBuf = (buf) => Array.from(buf).map(hex).join(' ');

function findNul(buffer, start) {
  const idx = buffer.indexOf(0x00, start);
  return idx === -1 ? buffer.length : idx;
}

const BARCODE_NAMES = {
  0: 'UPC-A', 1: 'UPC-E', 2: 'EAN13', 3: 'EAN8', 4: 'CODE39',
  5: 'ITF', 6: 'CODABAR', 65: 'UPC-A', 66: 'UPC-E', 67: 'EAN13',
  68: 'EAN8', 69: 'CODE39', 70: 'ITF', 71: 'CODABAR', 72: 'CODE93', 73: 'CODE128',
};

/**
 * Parses a raw ESC/POS byte buffer into:
 *  - lines: structured render-ready content (text runs, cuts, barcodes, qr codes, images)
 *  - log:   a sequential, human-readable list of every command the parser recognized
 * This is intentionally lenient: unknown sequences are logged and skipped rather than
 * throwing, since real-world print jobs from POS software are rarely "pure" ESC/POS.
 */
export function parseEscPos(buffer) {
  const log = [];
  const lines = [];

  let style = { bold: false, underline: 0, sizeW: 1, sizeH: 1 };
  let align = 'left';
  let currentLine = { type: 'text', align, runs: [] };

  const flushLine = () => {
    lines.push(currentLine);
    currentLine = { type: 'text', align, runs: [] };
  };
  const pushText = (text) => {
    if (!text) return;
    const runs = currentLine.runs;
    const last = runs[runs.length - 1];
    if (last && last.bold === style.bold && last.underline === style.underline &&
        last.sizeW === style.sizeW && last.sizeH === style.sizeH) {
      last.text += text;
    } else {
      runs.push({ text, ...style });
    }
  };
  const pushSpecialLine = (line) => {
    if (currentLine.runs.length) flushLine();
    lines.push(line);
    currentLine = { type: 'text', align, runs: [] };
  };

  let i = 0;
  const n = buffer.length;

  while (i < n) {
    const b = buffer[i];

    // --- plain control chars ---
    if (b === 0x0a) { // LF
      flushLine();
      log.push({ offset: i, cmd: 'LF', detail: 'line feed' });
      i += 1;
      continue;
    }
    if (b === 0x0d) { // CR - ignored by most printers
      i += 1;
      continue;
    }

    // --- ESC (0x1B) commands ---
    if (b === 0x1b) {
      const c = buffer[i + 1];

      if (c === 0x40) { // ESC @ - initialize
        style = { bold: false, underline: 0, sizeW: 1, sizeH: 1 };
        align = 'left';
        currentLine.align = align;
        log.push({ offset: i, cmd: 'ESC @', detail: 'Initialize printer (reset style)' });
        i += 2; continue;
      }
      if (c === 0x21) { // ESC ! n - select print mode
        const m = buffer[i + 2];
        style = {
          ...style,
          bold: !!(m & 0x08),
          sizeH: (m & 0x10) ? 2 : 1,
          sizeW: (m & 0x20) ? 2 : 1,
          underline: (m & 0x80) ? 1 : 0,
        };
        log.push({ offset: i, cmd: 'ESC !', detail: `Print mode 0x${hex(m)} (bold=${style.bold}, w=${style.sizeW}, h=${style.sizeH}, underline=${style.underline})` });
        i += 3; continue;
      }
      if (c === 0x45) { // ESC E n - bold
        const m = buffer[i + 2];
        style.bold = m !== 0;
        log.push({ offset: i, cmd: 'ESC E', detail: `Bold ${style.bold ? 'ON' : 'OFF'}` });
        i += 3; continue;
      }
      if (c === 0x2d) { // ESC - n - underline
        const m = buffer[i + 2];
        style.underline = m;
        log.push({ offset: i, cmd: 'ESC -', detail: `Underline mode ${m}` });
        i += 3; continue;
      }
      if (c === 0x61) { // ESC a n - justification
        const m = buffer[i + 2];
        align = m === 1 ? 'center' : m === 2 ? 'right' : 'left';
        currentLine.align = align;
        log.push({ offset: i, cmd: 'ESC a', detail: `Align ${align}` });
        i += 3; continue;
      }
      if (c === 0x64) { // ESC d n - feed n lines
        const m = buffer[i + 2];
        for (let k = 0; k < m; k++) flushLine();
        log.push({ offset: i, cmd: 'ESC d', detail: `Feed ${m} line(s)` });
        i += 3; continue;
      }
      if (c === 0x4a) { // ESC J n - feed n dot units
        flushLine();
        log.push({ offset: i, cmd: 'ESC J', detail: `Feed ${buffer[i + 2]} dot unit(s)` });
        i += 3; continue;
      }
      if (c === 0x70) { // ESC p m t1 t2 - cash drawer kick
        log.push({ offset: i, cmd: 'ESC p', detail: 'Generate pulse (open cash drawer)' });
        i += 5; continue;
      }
      if (c === 0x74) { // ESC t n - select codepage
        log.push({ offset: i, cmd: 'ESC t', detail: `Select character code table ${buffer[i + 2]}` });
        i += 3; continue;
      }
      if (c === 0x4d) { // ESC M n - select character font (cosmetic only, no render effect needed)
        log.push({ offset: i, cmd: 'ESC M', detail: `Select character font ${buffer[i + 2]}` });
        i += 3; continue;
      }
      if (c === 0x33 || c === 0x32) { // line spacing
        const len = c === 0x33 ? 3 : 2;
        log.push({ offset: i, cmd: c === 0x33 ? 'ESC 3' : 'ESC 2', detail: 'Set line spacing' });
        i += len; continue;
      }
      if (c === 0x69 || c === 0x6d) { // ESC i / ESC m - simple cut (some clone firmwares)
        pushSpecialLine({ type: 'cut' });
        log.push({ offset: i, cmd: c === 0x69 ? 'ESC i' : 'ESC m', detail: 'Paper cut' });
        i += 2; continue;
      }
      if (c === 0x2a) { // ESC * m nL nH - legacy bit image (column-major dot data)
        const m = buffer[i + 2];
        const nL = buffer[i + 3], nH = buffer[i + 4];
        const width = nL + nH * 256;
        const bytesPerCol = (m === 32 || m === 33) ? 3 : 1; // 24-dot vs 8-dot density
        const height = bytesPerCol * 8;
        const dataLen = width * bytesPerCol;
        const colData = buffer.slice(i + 5, i + 5 + dataLen);

        // Convert column-major (1 column = bytesPerCol bytes, MSB-first top-to-bottom)
        // into row-major scanlines so it can be PNG-encoded the same way as GS v 0.
        const widthBytes = Math.ceil(width / 8);
        const rows = [];
        for (let y = 0; y < height; y++) rows.push(Buffer.alloc(widthBytes));
        for (let x = 0; x < width; x++) {
          for (let b = 0; b < bytesPerCol; b++) {
            const byte = colData[x * bytesPerCol + b] ?? 0;
            for (let k = 0; k < 8; k++) {
              const bit = (byte >> (7 - k)) & 1;
              if (!bit) continue;
              const y = b * 8 + k;
              const rowByteIdx = x >> 3;
              const bitIdx = 7 - (x & 7);
              rows[y][rowByteIdx] |= (1 << bitIdx);
            }
          }
        }

        pushSpecialLine({ type: 'image', width, height, rows });
        log.push({ offset: i, cmd: 'ESC *', detail: `Bit image, mode ${m}, ${width}x${height}px` });
        i += 5 + dataLen; continue;
      }

      // Unknown ESC sequence — log and best-effort skip so we don't desync forever
      log.push({ offset: i, cmd: 'ESC ?', detail: `Unrecognized: 1B ${hex(c ?? 0)} — skipped 2 bytes`, raw: hexBuf(buffer.slice(i, i + 2)) });
      i += 2; continue;
    }

    // --- GS (0x1D) commands ---
    if (b === 0x1d) {
      const c = buffer[i + 1];

      if (c === 0x21) { // GS ! n - character size
        const m = buffer[i + 2];
        style.sizeW = (m & 0x0f) + 1;
        style.sizeH = ((m >> 4) & 0x0f) + 1;
        log.push({ offset: i, cmd: 'GS !', detail: `Character size w=${style.sizeW} h=${style.sizeH}` });
        i += 3; continue;
      }
      if (c === 0x56) { // GS V m [n] - cut
        const m = buffer[i + 2];
        const hasFeedParam = (m === 2 || m === 3 || m === 66 || m === 67);
        pushSpecialLine({ type: 'cut' });
        log.push({ offset: i, cmd: 'GS V', detail: `Paper cut (mode ${m})` });
        i += hasFeedParam ? 4 : 3; continue;
      }
      if (c === 0x76 && buffer[i + 2] === 0x30) { // GS v 0 - raster bit image
        const xL = buffer[i + 4], xH = buffer[i + 5];
        const yL = buffer[i + 6], yH = buffer[i + 7];
        const widthBytes = xL + xH * 256;
        const height = yL + yH * 256;
        const dataLen = widthBytes * height;
        const data = buffer.slice(i + 8, i + 8 + dataLen);

        // GS v 0 data is already row-major, MSB-first — no conversion needed.
        const rows = [];
        for (let y = 0; y < height; y++) {
          rows.push(data.slice(y * widthBytes, (y + 1) * widthBytes));
        }

        pushSpecialLine({ type: 'image', width: widthBytes * 8, height, rows });
        log.push({ offset: i, cmd: 'GS v 0', detail: `Raster image ${widthBytes * 8}x${height}px` });
        i += 8 + dataLen; continue;
      }
      if (c === 0x6b) { // GS k - legacy barcode
        const m = buffer[i + 2];
        let data, next;
        if (m <= 6) {
          const end = findNul(buffer, i + 3);
          data = buffer.slice(i + 3, end);
          next = end + 1;
        } else {
          const len = buffer[i + 3];
          data = buffer.slice(i + 4, i + 4 + len);
          next = i + 4 + len;
        }
        const text = data.toString('latin1');
        pushSpecialLine({ type: 'barcode', symbology: BARCODE_NAMES[m] ?? `type ${m}`, data: text });
        log.push({ offset: i, cmd: 'GS k', detail: `Barcode (${BARCODE_NAMES[m] ?? m}) data: "${text}"` });
        i = next; continue;
      }
      if (c === 0x28 && buffer[i + 2] === 0x6b) { // GS ( k - 2D code (QR etc)
        const pL = buffer[i + 3], pH = buffer[i + 4];
        const len = pL + pH * 256;
        const block = buffer.slice(i + 5, i + 5 + len);
        const cn = block[0], fn = block[1];
        if (fn === 0x50) { // store data (m, then payload)
          const data = block.slice(3).toString('latin1');
          pushSpecialLine({ type: 'qrcode', data });
          log.push({ offset: i, cmd: 'GS ( k', detail: `2D code data stored: "${data}"` });
        } else if (fn === 0x51) { // print symbol
          log.push({ offset: i, cmd: 'GS ( k', detail: '2D code: print symbol' });
        } else {
          log.push({ offset: i, cmd: 'GS ( k', detail: `2D code function cn=${cn} fn=${fn}`, raw: hexBuf(block) });
        }
        i += 5 + len; continue;
      }

      log.push({ offset: i, cmd: 'GS ?', detail: `Unrecognized: 1D ${hex(c ?? 0)} — skipped 2 bytes`, raw: hexBuf(buffer.slice(i, i + 2)) });
      i += 2; continue;
    }

    // --- FS (0x1C) commands: NV (flash-stored) logo references ---
    if (b === 0x1c) {
      const c = buffer[i + 1];

      if (c === 0x70) { // FS p n m - print NV bit image #n
        const num = buffer[i + 2];
        pushSpecialLine({ type: 'nv-image-ref', number: num });
        log.push({ offset: i, cmd: 'FS p', detail: `Print stored logo #${num} — NOT renderable here: this only sends an ID, the actual pixel data was uploaded to the printer's flash memory in a separate, earlier command (often done once during printer setup, not per receipt).` });
        i += 4; continue;
      }
      if (c === 0x71) { // FS q n [defines] - define NV bit image(s) - rare to see in a per-receipt job
        log.push({ offset: i, cmd: 'FS q', detail: 'Define NV bit image (logo upload) — this command stores a logo into printer memory; if you see this in a normal receipt job, the logo bytes ARE present and should be supported, let me know.' });
        i += 3; continue; // best-effort; full multi-image variable-length parsing not implemented
      }

      log.push({ offset: i, cmd: 'FS ?', detail: `Unrecognized: 1C ${hex(c ?? 0)} — skipped 2 bytes` });
      i += 2; continue;
    }

    if (b === 0x09) { // tab
      pushText('\t');
      i += 1; continue;
    }
    if (b < 0x20) { // other unprintable control bytes - ignore
      i += 1; continue;
    }

    // --- plain text byte ---
    pushText(decodeByte(b));
    i += 1;
  }

  if (currentLine.runs.length) flushLine();

  const mergedLines = mergeImageBands(lines);
  const hadLineSpacingCmd = log.some((e) => e.cmd === 'ESC 3' || e.cmd === 'ESC 2');
  if (mergedLines.mergedAny && !hadLineSpacingCmd) {
    log.push({
      offset: -1,
      cmd: 'NOTE',
      detail: 'Multiple image bands were detected and stitched into one seamless preview. ' +
        'No ESC 3 / ESC 2 (line spacing) command was seen before them, so the printer falls back to its ' +
        'default line spacing for the LF between bands. If that default does not exactly match each band\u2019s ' +
        'height, the real printer may show a small gap that this stitched preview does not. To rule that out: ' +
        'set line spacing to match the band height before printing, or send the logo as a single GS v 0 raster ' +
        'image instead of multiple ESC * bands.',
    });
  }

  return { lines: mergedLines.lines, log };
}

// Stitches consecutive same-width image bands that are separated only by a single
// blank line (a bare LF, no other commands) into one combined image — this matches
// how tall logos are commonly split into 24-dot ESC * strips for printing.
function mergeImageBands(lines) {
  const merged = [];
  let mergedAny = false;
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    if (cur.type === 'image' && cur.rows) {
      let rows = cur.rows.slice();
      let height = cur.height;
      let j = i + 1;
      while (
        lines[j] && lines[j].type === 'text' && lines[j].runs.length === 0 &&
        lines[j + 1] && lines[j + 1].type === 'image' && lines[j + 1].rows &&
        lines[j + 1].width === cur.width
      ) {
        rows = rows.concat(lines[j + 1].rows);
        height += lines[j + 1].height;
        mergedAny = true;
        j += 2;
      }
      merged.push({ type: 'image', width: cur.width, height, rows });
      i = j;
      continue;
    }
    merged.push(cur);
    i += 1;
  }
  return { lines: merged, mergedAny };
}
