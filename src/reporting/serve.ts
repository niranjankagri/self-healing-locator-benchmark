import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png',
};

/** A small static server for the built site, on the loopback address only. Resolves when it is stopped. */
export function serveSite(site: string, port: number): Promise<number> {
  if (!fs.existsSync(path.join(site, 'index.html'))) throw new Error('No site yet: run npm run report first');
  const server = http.createServer((request, response) => {
    const url = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    const file = path.join(site, url.endsWith('/') ? `${url}index.html` : url);
    const inside = path.relative(site, file);
    if (
      inside.startsWith('..') ||
      path.isAbsolute(inside) ||
      !fs.existsSync(file) ||
      fs.statSync(file).isDirectory()
    ) {
      response.writeHead(404).end('Not found');
      return;
    }
    response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(response);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => process.stdout.write(`Dashboard: http://localhost:${port}\n`));
    process.once('SIGINT', () => server.close(() => resolve(0)));
  });
}
