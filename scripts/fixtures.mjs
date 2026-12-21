import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const files = new Map([
  ['/', 'broken.html'],
  ['/broken.html', 'broken.html'],
  ['/healthy.html', 'healthy.html'],
  ['/private.html', 'private.html'],
  ['/sample.png', 'sample.png'],
]);

export function startFixtures(port = 0) {
  const server = createServer(async (request, response) => {
    const pathname = request.url?.split('?')[0];
    const file = files.get(pathname);
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    try {
      const bytes = await readFile(new URL('../fixtures/' + file, import.meta.url));
      response.writeHead(200, {
        'Content-Type': file.endsWith('.png') ? 'image/png' : 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'",
      }).end(bytes);
    } catch { response.writeHead(500).end(); }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

if (pathToFileURL(process.argv[1]).href === import.meta.url) {
  const server = await startFixtures(4173);
  console.log('Fixtures: http://127.0.0.1:' + server.address().port);
}
