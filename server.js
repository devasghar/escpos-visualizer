import express from 'express';
import fs from 'fs';
import path from 'path';

const app = express();

app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }

  next();
});

app.use(express.json({ limit: '50mb' }));

fs.mkdirSync('./receipts', { recursive: true });

app.use('/receipts', express.static('./receipts'));

app.post('/print', (req, res) => {
  try {
    const { printers, data } = req.body;

    const timestamp = Date.now();
    const buffer = Buffer.from(data, 'base64');

    const binFile = path.join('./receipts', `${timestamp}.bin`);
    const hexFile = path.join('./receipts', `${timestamp}.hex.txt`);
    const txtFile = path.join('./receipts', `${timestamp}.txt`);
    const htmlFile = path.join('./receipts', `${timestamp}.html`);

    fs.writeFileSync(binFile, buffer);
    fs.writeFileSync(hexFile, buffer.toString('hex'));

    const preview = buffer
      .toString('latin1')
      .replace(/[\x00-\x08\x0B-\x1F\x7F-\x9F]/g, '');

    fs.writeFileSync(txtFile, preview);

    fs.writeFileSync(
      htmlFile,
      `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Receipt Preview</title>
<style>
body {
  background: #f5f5f5;
  padding: 20px;
  margin: 0;
}

.receipt {
  width: 80mm;
  min-height: 100px;
  margin: 0 auto;
  padding: 12px;
  background: white;
  font-family: monospace;
  white-space: pre-wrap;
  box-shadow: 0 2px 10px rgba(0,0,0,.15);
}
</style>
</head>
<body>
<div class="receipt">${preview
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')}</div>
</body>
</html>`
    );

    const previewUrl = `http://localhost:3001/receipts/${timestamp}.html`;

    console.log('------------------------------');
    console.log('Received print job');
    console.log('Printers:', printers);
    console.log('Bytes:', buffer.length);
    console.log('Saved:', `${timestamp}.bin`);
    console.log('Preview:', previewUrl);
    console.log('------------------------------');

    res.json({
      success: true,
      bytes: buffer.length,
      file: `${timestamp}.bin`,
      preview: previewUrl,
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

app.listen(3001, '0.0.0.0', () => {
  console.log('Fake printer listening on http://localhost:3001');
});