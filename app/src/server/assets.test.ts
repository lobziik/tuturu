/**
 * Unit tests for asset hash injection into index.html.
 *
 * @module server/assets.test
 */

import { describe, test, expect } from 'bun:test';
import { injectAssetHashes, loadAssets } from './assets';

const HASHES = { js: 'js1', css: 'css1', e2eeWorkerJs: 'worker1' };
const PAGE =
  '<head><link rel="stylesheet" href="styles.css"></head><script src="index.js"></script>';

describe('injectAssetHashes', () => {
  test('versions the script, the stylesheet and the E2EE worker', () => {
    const html = injectAssetHashes(PAGE, HASHES);
    expect(html).toContain('src="index.js?v=js1"');
    expect(html).toContain('href="styles.css?v=css1"');
    expect(html).toContain('<meta name="e2ee-worker-hash" content="worker1">');
  });

  test.each(['src="index.js"', 'href="styles.css"', '</head>'])('throws without %s', (anchor) => {
    expect(() => injectAssetHashes(PAGE.replace(anchor, ''), HASHES)).toThrow(anchor);
  });
});

describe('loadAssets', () => {
  test('the served page carries the worker hash and no inline script', async () => {
    const { text, etags } = await loadAssets();
    const workerHash = etags.e2eeWorkerJs.replaceAll('"', '');
    expect(text.indexHtml).toContain(`<meta name="e2ee-worker-hash" content="${workerHash}">`);
    // The CSP blocks inline scripts, so every script tag needs a src
    expect(text.indexHtml).not.toMatch(/<script(?![^>]*\ssrc=)/);
  });
});
