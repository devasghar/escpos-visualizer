import express from 'express';
import fs from 'fs';
import http from 'http';
import https from 'https';
import os from 'os';
import path from 'path';
import { parseEscPos } from './escpos-parser.mjs';
import { pngDataUri } from './png-encoder.mjs';

const app = express();

app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

app.use(express.json({ limit: '50mb' }));

fs.mkdirSync('./receipts', { recursive: true });
app.use('/receipts', express.static('./receipts'));

const esc = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function renderRun(run) {
  const transforms = [];
  if (run.sizeW > 1 || run.sizeH > 1) {
    transforms.push(`display:inline-block;transform:scale(${run.sizeW},${run.sizeH});transform-origin:left top;`);
  }
  const css = [
    run.bold ? 'font-weight:700;' : '',
    run.underline ? `text-decoration:underline;text-decoration-thickness:${run.underline}px;` : '',
    ...transforms,
  ].join('');
  return `<span style="${css}">${esc(run.text)}</span>`;
}

function renderLines(lines) {
  return lines.map((line) => {
    if (line.type === 'cut') {
      return `<div class="cut">✂ — — — — — — — — — — — — — — — — — — —</div>`;
    }
    if (line.type === 'barcode') {
      return `<div class="placeholder barcode">▌│▌║▌│║▌ <b>${esc(line.symbology)}</b><br>${esc(line.data)}</div>`;
    }
    if (line.type === 'qrcode') {
      return `<div class="placeholder qrcode">▦ QR CODE<br><small>${esc(line.data)}</small></div>`;
    }
    if (line.type === 'nv-image-ref') {
      return `<div class="placeholder nvimage">⚠ Stored logo #${line.number} referenced<br><small>Pixel data not in this stream — it was uploaded to the printer's flash memory separately, likely during setup.</small></div>`;
    }
    if (line.type === 'image') {
      if (line.rows && line.rows.length) {
        const uri = pngDataUri(line.width, line.height, line.rows);
        const displayW = Math.min(line.width, 360); // scale down oversized logos for the preview
        return `<div class="logo"><img src="${uri}" width="${displayW}" alt="logo ${line.width}x${line.height}"><div class="logo-caption">${line.width}×${line.height}px</div></div>`;
      }
      const w = Math.min(line.width || 200, 384);
      const h = Math.min(line.height || 60, 300);
      return `<div class="placeholder image" style="width:${w}px;height:${h}px;line-height:${h}px;">IMAGE ${w}×${h}px (no pixel data captured)</div>`;
    }
    // text line
    const align = line.align === 'center' ? 'center' : line.align === 'right' ? 'right' : 'left';
    const content = line.runs.length ? line.runs.map(renderRun).join('') : '&nbsp;';
    return `<div class="line" style="text-align:${align};">${content}</div>`;
  }).join('\n');
}

function renderLog(log) {
  const rows = log.map((e) => {
    if (e.cmd === 'NOTE') {
      return `
    <tr class="note-row">
      <td colspan="3" class="note">\u26A0 ${esc(e.detail)}</td>
    </tr>`;
    }
    return `
    <tr>
      <td class="off">${e.offset}</td>
      <td class="cmd">${esc(e.cmd)}</td>
      <td class="detail">${esc(e.detail)}${e.raw ? `<br><code class="raw">${esc(e.raw)}</code>` : ''}</td>
    </tr>`;
  }).join('');
  return `
    <table class="log">
      <thead><tr><th>Offset</th><th>Command</th><th>Decoded</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function buildPage({ buffer, lines, log, widthMm, timestamp }) {
  const widthPx = widthMm === 58 ? 288 : 395; // visual approximation, tuned to avoid clipping double-size text
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>ESC/POS Receipt Preview — ${timestamp}</title>
<style>
  * { box-sizing: border-box; }
  body {
    background: #2b2d31;
    color: #e3e3e3;
    font-family: -apple-system, system-ui, sans-serif;
    margin: 0;
    padding: 24px;
    display: flex;
    gap: 32px;
    align-items: flex-start;
    flex-wrap: wrap;
  }
  h2 { font-size: 14px; font-weight: 600; color: #9aa0a6; text-transform: uppercase; letter-spacing: .05em; margin: 0 0 10px; }
  .meta { font-size: 12px; color: #9aa0a6; margin-bottom: 16px; }
  .meta a { color: #6ea8fe; }

  .receipt-wrap { background: #1c1d20; padding: 20px; border-radius: 8px; }
  .receipt {
    width: ${widthPx}px;
    background: #fdfdfb;
    color: #111;
    font-family: 'Courier New', monospace;
    font-size: 13px;
    line-height: 1.35;
    padding: 14px 10px;
    box-shadow: 0 4px 18px rgba(0,0,0,.4);
    word-wrap: break-word;
    white-space: pre-wrap;
  }
  .line { white-space: pre-wrap; }
  .cut { text-align: center; color: #999; font-size: 11px; margin: 6px 0; letter-spacing: 2px; }
  .placeholder {
    margin: 8px auto;
    text-align: center;
    background: #eee;
    border: 1px dashed #999;
    color: #555;
    font-size: 11px;
    padding: 8px;
    overflow: hidden;
  }
  .placeholder small { font-size: 10px; word-break: break-all; }
  .placeholder.nvimage { background: #3a2f1f; border-color: #c98a2c; color: #e8b85c; }
  .logo { text-align: center; margin: 8px 0; }
  .logo img { image-rendering: pixelated; max-width: 100%; }
  .logo-caption { font-size: 10px; color: #888; margin-top: 2px; }

  .panel { flex: 1; min-width: 380px; max-width: 640px; }
  table.log { width: 100%; border-collapse: collapse; font-size: 12px; background: #1c1d20; border-radius: 8px; overflow: hidden; }
  table.log th { text-align: left; padding: 8px 10px; background: #26282c; color: #9aa0a6; font-weight: 600; }
  table.log td { padding: 6px 10px; border-top: 1px solid #2f3136; vertical-align: top; }
  table.log td.off { color: #6ea8fe; font-family: monospace; width: 50px; }
  table.log td.cmd { font-family: monospace; color: #f5b461; white-space: nowrap; }
  code.raw { color: #888; font-size: 10px; }
  .note { background: #3a2f1f; color: #e8b85c; font-size: 11px; line-height: 1.5; padding: 10px; }

  .tabs { display: flex; gap: 8px; margin-bottom: 12px; }
  .tabs a { color: #9aa0a6; text-decoration: none; font-size: 12px; padding: 4px 10px; border: 1px solid #3a3c40; border-radius: 14px; }
  .tabs a:hover { color: #e3e3e3; border-color: #6ea8fe; }
</style>
</head>
<body>
  <div class="receipt-wrap">
    <h2>Rendered Receipt (${widthMm}mm)</h2>
    <div class="receipt">
${renderLines(lines)}
    </div>
    <div class="meta">
      <a href="?width=${widthMm === 58 ? 80 : 58}">switch to ${widthMm === 58 ? 80 : 58}mm width</a>
    </div>
  </div>

  <div class="panel">
    <h2>Command Log (${log.length} commands, ${buffer.length} bytes)</h2>
    <div class="tabs">
      <a href="./${timestamp}.bin">.bin</a>
      <a href="./${timestamp}.hex.txt">.hex</a>
    </div>
    ${renderLog(log)}
  </div>
</body>
</html>`;
}

app.post('/print', (req, res) => {
  try {
    const { printers, data, ...rest } = req.body;
    const extraKeys = Object.keys(rest);
    if (extraKeys.length) {
      console.warn('⚠ Request body has extra fields not currently handled:', extraKeys);
      console.warn('  If your logo is sent separately from `data`, it might be here.');
    }

    const timestamp = Date.now();
    const buffer = Buffer.from(data, 'base64');

    const binFile = path.join('./receipts', `${timestamp}.bin`);
    const hexFile = path.join('./receipts', `${timestamp}.hex.txt`);
    const htmlFile = path.join('./receipts', `${timestamp}.html`);

    fs.writeFileSync(binFile, buffer);
    fs.writeFileSync(hexFile, buffer.toString('hex'));

    const { lines, log } = parseEscPos(buffer);
    const widthMm = req.query.width === '58' ? 58 : 80;
    const html = buildPage({ buffer, lines, log, widthMm, timestamp });
    fs.writeFileSync(htmlFile, html);

    const previewUrl = `${req.protocol}://${req.get('host')}/receipts/${timestamp}.html`;

    console.log('------------------------------');
    console.log('Received print job');
    console.log('Printers:', printers);
    console.log('Bytes:', buffer.length);
    console.log('Commands parsed:', log.length);
    console.log('Preview:', previewUrl);
    console.log('------------------------------');

    res.json({
      success: true,
      bytes: buffer.length,
      commands: log.length,
      file: `${timestamp}.bin`,
      preview: previewUrl,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Re-render an already-saved .bin with a different paper width, e.g.
// GET /receipts/1700000000000.html?width=58 is handled by static middleware (no re-parse),
// so this route lets you re-render on demand instead.
app.get('/render/:timestamp', (req, res) => {
  try {
    const { timestamp } = req.params;
    const binFile = path.join('./receipts', `${timestamp}.bin`);
    if (!fs.existsSync(binFile)) return res.status(404).send('Not found');

    const buffer = fs.readFileSync(binFile);
    const { lines, log } = parseEscPos(buffer);
    const widthMm = req.query.width === '58' ? 58 : 80;
    res.send(buildPage({ buffer, lines, log, widthMm, timestamp }));
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// ---------------------------------------------------------------------
// HTTPS support
//
// Looks for a cert/key pair (mkcert-style) at the paths below. If found,
// starts an HTTPS server; otherwise falls back to plain HTTP so the tool
// still works with zero setup.
//
// Generate a cert with mkcert (same approach as the print agent):
//   mkcert -install
//   mkcert -cert-file certs/cert.pem -key-file certs/key.pem localhost 127.0.0.1 ::1 <LAN_IP>
//
// Override paths/port via env vars if you want a different location:
//   SSL_CERT_FILE, SSL_KEY_FILE, PORT, HOST
// ---------------------------------------------------------------------

const PORT = process.env.PORT || 3001;
const HOST = process.env.HOST || '0.0.0.0';
const CERT_FILE = process.env.SSL_CERT_FILE || './certs/cert.pem';
const KEY_FILE = process.env.SSL_KEY_FILE || './certs/key.pem';

function getLanIps() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) ips.push(iface.address);
    }
  }
  return ips;
}

const hasCerts = fs.existsSync(CERT_FILE) && fs.existsSync(KEY_FILE);

let server;
let scheme;

if (hasCerts) {
  const options = {
    key: fs.readFileSync(KEY_FILE),
    cert: fs.readFileSync(CERT_FILE),
  };
  server = https.createServer(options, app);
  scheme = 'https';
} else {
  server = http.createServer(app);
  scheme = 'http';
}

server.listen(PORT, HOST, () => {
  console.log(`Fake printer (ESC/POS visual debugger) listening on ${scheme}://localhost:${PORT}`);
  if (!hasCerts) {
    console.log(`(No cert found at ${CERT_FILE} / ${KEY_FILE} — serving plain HTTP.`);
    console.log(` Run ./generate-certificate.sh to generate one and restart to get HTTPS.)`);
  }
  const lanIps = getLanIps();
  if (lanIps.length) {
    console.log('LAN access:');
    for (const ip of lanIps) console.log(`  ${scheme}://${ip}:${PORT}`);
  }
});
