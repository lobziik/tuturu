/**
 * Builds the release SBOM (CycloneDX) from two Syft reports plus what Syft can't see.
 *
 * Syft reads the image's OS packages and the npm packages in bun.lock. It can't look
 * inside the compiled server, so the Bun runtime and the C/C++ libraries linked into
 * the mediasoup worker are added here, with versions taken from the build itself.
 *
 * Usage: bun src/tools/sbom.ts --image <syft.json> --npm <syft.json> \
 *   --mediasoup <package dir> --bun-version <x.y.z> --app-version <x.y.z> --out <file>
 *
 * @module tools/sbom
 */

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';

const componentSchema = z.looseObject({
  type: z.string(),
  name: z.string().min(1),
  version: z.string().optional(),
  'bom-ref': z.string().min(1),
  purl: z.string().optional(),
});

const dependencySchema = z.looseObject({
  ref: z.string(),
  dependsOn: z.array(z.string()).optional(),
});

/** The parts of a CycloneDX document that the merge touches; the rest is passed through. */
const bomSchema = z.looseObject({
  $schema: z.string(),
  bomFormat: z.literal('CycloneDX'),
  specVersion: z.string(),
  metadata: z.looseObject({ tools: z.unknown() }),
  components: z.array(componentSchema).min(1),
  dependencies: z.array(dependencySchema).default([]),
});

type Component = z.infer<typeof componentSchema>;
type Bom = z.infer<typeof bomSchema>;

/** Libraries mediasoup ships but doesn't link into a Linux release build of the worker. */
const NOT_LINKED = new Set(['catch2', 'wingetopt']);

/** Names scanners know these libraries by. A generic purl alone matches no advisories. */
const CPE_VENDOR_PRODUCT: Record<string, string> = {
  openssl: 'openssl:openssl',
  libuv: 'libuv:libuv',
  bun: 'bun:bun',
};

/** Describe a library that is compiled into one of our binaries. */
function nativeComponent(name: string, version: string, sourceUrl: string): Component {
  const purl = `pkg:generic/${name}@${version}?download_url=${encodeURIComponent(sourceUrl)}`;
  const cpe = CPE_VENDOR_PRODUCT[name];
  return {
    type: 'library',
    'bom-ref': purl,
    name,
    version,
    purl,
    ...(cpe ? { cpe: `cpe:2.3:a:${cpe}:${version}:*:*:*:*:*:*:*` } : {}),
  };
}

/**
 * Read a library's version from its Meson wrap file, which pins the exact source.
 *
 * @throws If the file has no recognisable `directory` or `source_url`
 */
export function parseWrap(name: string, content: string): Component {
  const directory = /^directory\s*=\s*(\S+)$/m.exec(content)?.[1];
  const sourceUrl = /^source_url\s*=\s*(\S+)$/m.exec(content)?.[1];
  // "openssl-3.0.8", "libuv-v1.51.0", "liburing-liburing-2.14" or "usrsctp-<commit>"
  const version = directory && /-(?:v?(\d+\.[\w.-]+)|([0-9a-f]{40}))$/.exec(directory);
  const parsed = version && (version[1] ?? version[2]);
  if (!parsed || !sourceUrl) {
    throw new Error(`[SBOM] Can't read the version of ${name} from its .wrap file:\n${content}`);
  }
  return nativeComponent(name, parsed, sourceUrl);
}

/**
 * Read the commit of the libwebrtc subset that mediasoup vendors without a wrap file.
 *
 * @throws If the README no longer names the commit
 */
export function parseLibwebrtc(readme: string): Component {
  const commit = /libwebrtc commit: ([0-9a-f]{40})/.exec(readme)?.[1];
  if (!commit) {
    throw new Error("[SBOM] mediasoup's libwebrtc README doesn't name the vendored commit");
  }
  return nativeComponent(
    'libwebrtc',
    commit,
    `https://webrtc.googlesource.com/src/+archive/${commit}.tar.gz`,
  );
}

/** List the C/C++ libraries linked into the mediasoup worker. */
async function readWorkerLibraries(mediasoupDir: string): Promise<Component[]> {
  const subprojects = join(mediasoupDir, 'worker/subprojects');
  const names = (await readdir(subprojects))
    .filter((file) => file.endsWith('.wrap'))
    .map((file) => file.slice(0, -'.wrap'.length))
    .filter((name) => !NOT_LINKED.has(name))
    .sort((a, b) => a.localeCompare(b));
  if (names.length === 0) throw new Error(`[SBOM] No .wrap files in ${subprojects}`);

  const wrapped = await Promise.all(
    names.map(async (name) =>
      parseWrap(name, await Bun.file(join(subprojects, `${name}.wrap`)).text()),
    ),
  );
  const readme = await Bun.file(join(mediasoupDir, 'worker/deps/libwebrtc/README.md')).text();
  return [...wrapped, parseLibwebrtc(readme)];
}

/** Describe the Bun runtime embedded in the compiled server. */
export function bunComponent(version: string): Component {
  if (!/^\d+\.\d+\.\d+/.test(version)) {
    throw new Error(`[SBOM] "${version}" is not a Bun version`);
  }
  return nativeComponent(
    'bun',
    version,
    `https://github.com/oven-sh/bun/archive/refs/tags/bun-v${version}.tar.gz`,
  );
}

/**
 * Whether a Syft component belongs in the SBOM. Leaves out:
 * - single files: thousands of them, already covered by their packages;
 * - Python packages: they all come from RPMs that are listed too, and under their
 *   upstream versions scanners miss the fixes Red Hat backported;
 * - the npm `bun` package: a development tool, whose version can differ from the
 *   runtime in the binary.
 */
function isShipped(component: Component): boolean {
  if (component.type === 'file') return false;
  return !/^pkg:(pypi\/|npm\/(bun@|%40oven\/bun-))/.test(component.purl ?? '');
}

/** What {@link mergeSbom} needs besides the two Syft reports */
interface MergeOptions {
  appVersion: string;
  native: Component[];
}

/**
 * Merge the reports into one document that describes the whole image.
 *
 * @throws If the reports use different CycloneDX versions or share a component reference
 */
export function mergeSbom(image: Bom, npm: Bom, { appVersion, native }: MergeOptions): Bom {
  if (image.specVersion !== npm.specVersion) {
    throw new Error(`[SBOM] CycloneDX versions differ: ${image.specVersion}, ${npm.specVersion}`);
  }

  const components = [
    ...image.components.filter(isShipped),
    ...npm.components.filter(isShipped),
    ...native,
  ];
  const refs = new Set(components.map((component) => component['bom-ref']));
  if (refs.size !== components.length) throw new Error('[SBOM] Duplicate bom-ref after the merge');

  const root = `pkg:oci/tuturu@${appVersion}?repository_url=ghcr.io/lobziik/tuturu`;
  return {
    $schema: image.$schema,
    bomFormat: 'CycloneDX',
    specVersion: image.specVersion,
    serialNumber: `urn:uuid:${crypto.randomUUID()}`,
    version: 1,
    metadata: {
      timestamp: new Date().toISOString(),
      tools: image.metadata.tools,
      component: { type: 'container', 'bom-ref': root, name: 'tuturu', version: appVersion },
    },
    components,
    // Drop edges to components that were left out: every ref must resolve
    dependencies: [...image.dependencies, ...npm.dependencies]
      .filter(({ ref }) => refs.has(ref))
      .map((dependency) => ({
        ...dependency,
        dependsOn: (dependency.dependsOn ?? []).filter((ref) => refs.has(ref)),
      })),
  };
}

/** Read and validate a Syft report. */
async function readBom(path: string): Promise<Bom> {
  return bomSchema.parse(await Bun.file(path).json());
}

/**
 * Command line entry point.
 *
 * @throws If an argument is missing or any input can't be read in full
 */
export async function main(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      image: { type: 'string' },
      npm: { type: 'string' },
      mediasoup: { type: 'string' },
      'bun-version': { type: 'string' },
      'app-version': { type: 'string' },
      out: { type: 'string' },
    },
  });
  const required = z.string().min(1);
  const args = z
    .object({
      image: required,
      npm: required,
      mediasoup: required,
      'bun-version': required,
      'app-version': required,
      out: required,
    })
    .parse(values);

  const sbom = mergeSbom(await readBom(args.image), await readBom(args.npm), {
    appVersion: args['app-version'],
    native: [bunComponent(args['bun-version']), ...(await readWorkerLibraries(args.mediasoup))],
  });
  await Bun.write(args.out, `${JSON.stringify(sbom, null, 2)}\n`);
  console.log(`[SBOM] ${sbom.components.length} components written to ${args.out}`);
}

if (import.meta.main) await main(Bun.argv.slice(2));
