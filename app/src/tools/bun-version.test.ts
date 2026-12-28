/**
 * Checks that every place that pins Bun pins the same version. The compiled server
 * embeds the Bun of the build image, so a mismatch means CI tests another runtime
 * than the one that ships.
 *
 * @module tools/bun-version.test
 */

import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { Glob } from 'bun';
import packageJson from '../../package.json';

const ROOT = join(import.meta.dir, '../../..');

/** Find every Bun version named in the CI configuration and the Dockerfiles. */
async function findPins(): Promise<{ file: string; version: string }[]> {
  const pins: { file: string; version: string }[] = [];
  const files = [
    ...new Glob('.github/**/*.yml').scanSync({ cwd: ROOT, dot: true }),
    ...new Glob('{app,container}/Dockerfile').scanSync({ cwd: ROOT }),
  ];
  for (const file of files) {
    const content = await Bun.file(join(ROOT, file)).text();
    // `bun-version: ${{ … }}` passes a value on and pins nothing
    for (const match of content.matchAll(/(?:bun-version: "?|oven\/bun:)([\w.]+)/g)) {
      // 0.0.0 stands for "no server in this image" in image-scan.yml
      if (match[1] && match[1] !== '0.0.0') pins.push({ file, version: match[1] });
    }
  }
  return pins;
}

test('Bun is pinned to one version everywhere', async () => {
  const expected = packageJson.dependencies.bun;
  const pins = await findPins();

  expect(pins.filter(({ version }) => version !== expected)).toEqual([]);
  expect(new Set(pins.map(({ file }) => file))).toContain('container/Dockerfile');
  expect(new Set(pins.map(({ file }) => file))).toContain('.github/workflows/ci.yml');
  expect(packageJson.devDependencies['bun-types']).toBe(expected);
});
