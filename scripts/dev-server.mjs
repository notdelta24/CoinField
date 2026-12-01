import { createServer as createViteServer } from 'vite';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import worker from '../worker/index.js';
import { readFile } from 'node:fs/promises';

try {
  const contents = await readFile('.env', 'utf8');
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^([A-Z][A-Z_0-9]*)=(.*)$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2];
  }
} catch { /* Local .env is optional. */ }

const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
const server = createServer(async (req, res) => {
  if (!req.url?.startsWith('/api/')) return vite.middlewares(req, res);
  try {
    const address = `http://${req.headers.host || 'localhost:5173'}${req.url}`;
    const request = new Request(address, { method: req.method, headers: req.headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : Readable.toWeb(req), duplex: 'half' });
    const response = await worker.fetch(request, process.env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch { res.writeHead(500); res.end('Local server error'); }
});
server.listen(5173, '0.0.0.0', () => console.log('Coinfield ready at http://localhost:5173'));
