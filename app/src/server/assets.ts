/**
 * Static asset loading and caching
 *
 * Handles embedded assets (compiled into executable) and ETag-based caching.
 * In dev mode: imports return string paths
 * In compiled mode: imports return BunFile objects
 */

import type { BunFile } from 'bun';
import { E2EE_WORKER_HASH_META } from '../shared/constants';

// Embedded static assets (bundled at compile time)
import indexHtml from '../../public/index.html' with { type: 'text' };
import styles from '../../public/styles.css' with { type: 'text' };
import clientJs from '../../public/index.js' with { type: 'text' };
import e2eeWorkerJs from '../../public/e2ee-worker.js' with { type: 'text' };

// Favicon assets - embedded as BunFile in compiled mode, string path in dev mode
import webmanifest from '../../public/site.webmanifest' with { type: 'text' };
import faviconIcoFile from '../../public/favicon.ico' with { type: 'file' };
import favicon16File from '../../public/favicon-16x16.png' with { type: 'file' };
import favicon32File from '../../public/favicon-32x32.png' with { type: 'file' };
import appleTouchIconFile from '../../public/apple-touch-icon.png' with { type: 'file' };
import androidChrome192File from '../../public/android-chrome-192x192.png' with { type: 'file' };
import androidChrome512File from '../../public/android-chrome-512x512.png' with { type: 'file' };

/**
 * Helper to read file content - handles both dev mode (string path) and compiled mode (BunFile)
 * In dev mode: import with { type: 'file' } returns a string path
 * In compiled mode: import with { type: 'file' } returns a BunFile object
 * TypeScript declares these as Blob (global.d.ts), but runtime behavior differs
 */
async function readFileContent(file: string | BunFile | Blob): Promise<ArrayBuffer> {
  if (typeof file === 'string') {
    return await Bun.file(file).arrayBuffer();
  }
  return await file.arrayBuffer();
}

/** Text assets with string content */
interface TextAssets {
  indexHtml: string;
  styles: string;
  clientJs: string;
  e2eeWorkerJs: string;
  webmanifest: string;
}

/** Binary assets as ArrayBuffers */
interface BinaryAssets {
  faviconIco: ArrayBuffer;
  favicon16: ArrayBuffer;
  favicon32: ArrayBuffer;
  appleTouchIcon: ArrayBuffer;
  androidChrome192: ArrayBuffer;
  androidChrome512: ArrayBuffer;
}

/** ETags for cache validation */
interface AssetEtags {
  html: string;
  css: string;
  js: string;
  e2eeWorkerJs: string;
  manifest: string;
}

/** All loaded assets */
export interface LoadedAssets {
  text: TextAssets;
  binary: BinaryAssets;
  etags: AssetEtags;
}

/** Content hashes of the assets that index.html refers to by versioned URL */
interface VersionedAssetHashes {
  js: string;
  css: string;
  e2eeWorkerJs: string;
}

/**
 * Put content hashes into index.html, so browsers fetch fresh assets after a deploy.
 *
 * The worker is loaded by the client and not by the HTML, so its hash goes into a
 * `<meta>` tag that `createE2eeWorker` reads.
 *
 * @throws If index.html has no place for one of the hashes. Serving it anyway would
 *   leave clients on stale assets.
 */
export function injectAssetHashes(html: string, hashes: VersionedAssetHashes): string {
  const replacements: [anchor: string, replacement: string][] = [
    ['src="index.js"', `src="index.js?v=${hashes.js}"`],
    ['href="styles.css"', `href="styles.css?v=${hashes.css}"`],
    [
      '</head>',
      `  <meta name="${E2EE_WORKER_HASH_META}" content="${hashes.e2eeWorkerJs}">\n</head>`,
    ],
  ];

  return replacements.reduce((result, [anchor, replacement]) => {
    if (!result.includes(anchor)) {
      throw new Error(
        `[Assets] public/index.html must contain ${anchor} literally: the server puts an asset hash there`,
      );
    }
    return result.replace(anchor, replacement);
  }, html);
}

/**
 * Load all static assets at startup.
 * Text assets are type-asserted from imports.
 * Binary assets are read into ArrayBuffers.
 * ETags are computed from content hashes.
 */
export async function loadAssets(): Promise<LoadedAssets> {
  // Read binary content
  const [faviconIco, favicon16, favicon32, appleTouchIcon, androidChrome192, androidChrome512] =
    await Promise.all([
      readFileContent(faviconIcoFile),
      readFileContent(favicon16File),
      readFileContent(favicon32File),
      readFileContent(appleTouchIconFile),
      readFileContent(androidChrome192File),
      readFileContent(androidChrome512File),
    ]);

  // Type assertions for text assets
  const indexHtmlStr = indexHtml as unknown as string;
  const stylesStr = styles as unknown as string;
  const clientJsStr = clientJs as unknown as string;
  const e2eeWorkerJsStr = e2eeWorkerJs as unknown as string;
  const webmanifestStr = webmanifest as unknown as string;

  // Compute content hashes once (reused for both ETags and cache-busting query params)
  const jsHash = Bun.hash(clientJsStr).toString(16);
  const cssHash = Bun.hash(stylesStr).toString(16);

  const e2eeWorkerJsHash = Bun.hash(e2eeWorkerJsStr).toString(16);

  const indexHtmlBusted = injectAssetHashes(indexHtmlStr, {
    js: jsHash,
    css: cssHash,
    e2eeWorkerJs: e2eeWorkerJsHash,
  });

  // Compute ETags — HTML ETag uses modified content (what we actually serve)
  const etags: AssetEtags = {
    html: `"${Bun.hash(indexHtmlBusted).toString(16)}"`,
    css: `"${cssHash}"`,
    js: `"${jsHash}"`,
    e2eeWorkerJs: `"${e2eeWorkerJsHash}"`,
    manifest: `"${Bun.hash(webmanifestStr).toString(16)}"`,
  };

  return {
    text: {
      indexHtml: indexHtmlBusted,
      styles: stylesStr,
      clientJs: clientJsStr,
      e2eeWorkerJs: e2eeWorkerJsStr,
      webmanifest: webmanifestStr,
    },
    binary: {
      faviconIco,
      favicon16,
      favicon32,
      appleTouchIcon,
      androidChrome192,
      androidChrome512,
    },
    etags,
  };
}
