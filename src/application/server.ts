import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { fromRoot } from '../configuration/config.ts';
import type { ApplicationName, Release } from '../models/types.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

/** Answers one request for one application, or returns null when the path does not exist. */
export type RequestHandler = (request: {
  path: string;
  release: Release;
}) => { type: string; body: string } | null;

const escape = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');

/** The shop from the Healenium repository: plain files per release, as its own DemoShop serves them. */
const toolboxShop: RequestHandler = ({ path: url, release }) => {
  const name = url === '/' ? 'index.html' : url.slice(1);
  if (!/^[a-z-]+\.(html|css|js)$/.test(name)) return null;
  const file = fromRoot('fixtures', 'toolbox-shop', release, name);
  return fs.existsSync(file)
    ? { type: TYPES[path.extname(name)] ?? 'text/plain', body: fs.readFileSync(file, 'utf8') }
    : null;
};

const depotPages = (): Record<string, string> =>
  JSON.parse(fs.readFileSync(fromRoot('fixtures', 'depot', 'pages.json'), 'utf8')) as Record<string, string>;

/** The Depot console: page fragments in a shared layout, a JSON API and simple pages behind every other link. */
function depot(): RequestHandler {
  const pages = depotPages();
  const layout = (title: string, body: string): string =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(title)}</title>` +
    `<link rel="stylesheet" href="/_shared/depot.css"><script src="/_shared/depot.js"></script></head>` +
    `<body><main>\n${body}</main><p id="status" role="status"></p></body></html>`;
  return ({ path: url, release }) => {
    if (url.startsWith('/api/')) return { type: 'application/json', body: '{"ok":true}' };
    const shared = /^\/_shared\/(depot\.(?:js|css))$/.exec(url)?.[1];
    if (shared) {
      return {
        type: TYPES[path.extname(shared)] ?? 'text/plain',
        body: fs.readFileSync(fromRoot('fixtures', 'depot', '_shared', shared), 'utf8'),
      };
    }
    const id = /^\/app\/([a-z-]+)$/.exec(url)?.[1];
    const title = id === undefined ? undefined : pages[id];
    if (id !== undefined && title !== undefined) {
      return {
        type: 'text/html; charset=utf-8',
        body: layout(title, fs.readFileSync(fromRoot('fixtures', 'depot', id, `${release}.html`), 'utf8')),
      };
    }
    if (url === '/favicon.ico' || url.startsWith('/app/')) return null;
    return { type: 'text/html; charset=utf-8', body: layout(url, `<h1>${escape(url)}</h1>\n`) };
  };
}

/**
 * One application behind one address. {@link deploy} swaps the release at the same URL, the way a deployment
 * does, so nothing in the address tells the releases apart. Each benchmark worker owns its own server.
 */
export class ApplicationServer {
  readonly name: ApplicationName;
  private readonly server: http.Server;
  private release: Release = 'v1';

  private constructor(name: ApplicationName) {
    this.name = name;
    const handle = name === 'depot' ? depot() : toolboxShop;
    this.server = http.createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      // Used by the Java harness, which runs in another process
      if (request.method === 'POST' && url.pathname === '/__release') {
        this.release = url.searchParams.get('to') === 'v2' ? 'v2' : 'v1';
        response.writeHead(204).end();
        return;
      }
      const answer = handle({ path: url.pathname, release: this.release });
      request.resume();
      if (!answer) {
        response.writeHead(404).end();
        return;
      }
      // no-store: after deploy() the browser must fetch the new release
      response.writeHead(200, { 'content-type': answer.type, 'cache-control': 'no-store' }).end(answer.body);
    });
  }

  static async start(name: ApplicationName): Promise<ApplicationServer> {
    const app = new ApplicationServer(name);
    await new Promise<void>((resolve, reject) => {
      app.server.once('error', reject);
      app.server.listen(0, '127.0.0.1', resolve);
    });
    return app;
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  get currentRelease(): Release {
    return this.release;
  }

  /** Replaces the release behind the URL. Pages already open keep their old HTML until reloaded. */
  deploy(release: Release): void {
    this.release = release;
  }

  pageUrl(page: string): string {
    return this.name === 'depot' ? `${this.baseUrl}/app/${page}` : `${this.baseUrl}/${page}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}
