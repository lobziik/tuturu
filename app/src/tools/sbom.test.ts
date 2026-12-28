/**
 * Unit tests for the release SBOM merge.
 *
 * @module tools/sbom.test
 */

import { describe, test, expect } from 'bun:test';
import { bunComponent, mergeSbom, parseLibwebrtc, parseWrap } from './sbom';

type Bom = Parameters<typeof mergeSbom>[0];

/** Build a minimal wrap file. */
function wrap(directory: string): string {
  return `[wrap-file]\ndirectory = ${directory}\nsource_url = https://example.com/x.tar.gz\n`;
}

/** Build a minimal Syft report with the given components. */
function bom(components: Bom['components'], overrides: Partial<Bom> = {}): Bom {
  return {
    $schema: 'http://cyclonedx.org/schema/bom-1.7.schema.json',
    bomFormat: 'CycloneDX',
    specVersion: '1.7',
    metadata: { tools: {} },
    components,
    dependencies: [],
    ...overrides,
  };
}

/** Build a component that uses its purl as the reference. */
function component(purl: string, type = 'library'): Bom['components'][number] {
  return { type, name: purl, 'bom-ref': purl, purl };
}

const OPTIONS = { appVersion: '1.2.3', native: [bunComponent('1.3.14')] };

describe('parseWrap', () => {
  const commit = 'fd070e05a7474f38c7fecdf4d4b6005d2547ee00';

  test.each([
    ['openssl', 'openssl-3.0.8', '3.0.8'],
    ['libuv', 'libuv-v1.51.0', '1.51.0'],
    ['libsrtp3', 'libsrtp-3.0.0-beta', '3.0.0-beta'],
    ['liburing', 'liburing-liburing-2.14', '2.14'],
    ['abseil-cpp', 'abseil-cpp-20240722.0', '20240722.0'],
    ['usrsctp', `usrsctp-${commit}`, commit],
  ])('%s: reads %s', (name, directory, version) => {
    expect(parseWrap(name, wrap(directory))).toMatchObject({ name, version });
  });

  test('gives OpenSSL the CPE that scanners match advisories by', () => {
    expect(parseWrap('openssl', wrap('openssl-3.0.8'))).toMatchObject({
      cpe: 'cpe:2.3:a:openssl:openssl:3.0.8:*:*:*:*:*:*:*',
    });
  });

  test('throws on an unknown format instead of guessing', () => {
    expect(() => parseWrap('x', wrap('x-master'))).toThrow('x');
    expect(() => parseWrap('x', 'directory = x-1.0\n')).toThrow('x');
  });
});

test('parseLibwebrtc reads the vendored commit or throws', () => {
  const commit = '2bac7da1349c75e5cf89612ab9619a1920d5d974';
  expect(parseLibwebrtc(`* libwebrtc commit: ${commit}\n`).version).toBe(commit);
  expect(() => parseLibwebrtc('# README')).toThrow('commit');
});

test('bunComponent rejects anything that is not a version', () => {
  expect(bunComponent('1.3.14').version).toBe('1.3.14');
  expect(() => bunComponent('')).toThrow('Bun version');
});

describe('mergeSbom', () => {
  test('keeps packages, drops files, RPM-owned Python packages and the npm bun package', () => {
    const merged = mergeSbom(
      bom([
        component('pkg:rpm/redhat/nginx@1'),
        component('/etc/passwd', 'file'),
        component('pkg:pypi/idna@3.7'),
      ]),
      bom([
        component('pkg:npm/zod@4.6.7'),
        component('pkg:npm/bun@1.3.11'),
        component('pkg:npm/%40oven/bun-linux-x64@1.3.11'),
        component('pkg:npm/bunyan@1.0.0'),
      ]),
      OPTIONS,
    );
    expect(merged.components.map((c) => c.name)).toEqual([
      'pkg:rpm/redhat/nginx@1',
      'pkg:npm/zod@4.6.7',
      'pkg:npm/bunyan@1.0.0',
      'bun',
    ]);
  });

  test('leaves no dependency that points at a dropped component', () => {
    const merged = mergeSbom(
      bom([component('a'), component('b'), component('f', 'file')], {
        dependencies: [
          { ref: 'a', dependsOn: ['b', 'f'] },
          { ref: 'f', dependsOn: ['a'] },
        ],
      }),
      bom([component('c')], { dependencies: [{ ref: 'c' }] }),
      OPTIONS,
    );
    expect(merged.dependencies).toEqual([
      { ref: 'a', dependsOn: ['b'] },
      { ref: 'c', dependsOn: [] },
    ]);
  });

  test('throws on duplicate references and on different spec versions', () => {
    const one = bom([component('a')]);
    expect(() => mergeSbom(one, one, OPTIONS)).toThrow('Duplicate');
    expect(() => mergeSbom(one, bom([component('b')], { specVersion: '1.6' }), OPTIONS)).toThrow(
      'differ',
    );
  });
});
