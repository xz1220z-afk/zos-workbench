#!/usr/bin/env node
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {buildPwa, requireCurrent} from './build-pwa.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const checkout = new URL('../', import.meta.url);
const publicBase = 'https://xz1220z-afk.github.io/zos-workbench/';

// --local reads only checkout files. Remote checks read the exact URLs used by
// the PWA so a stale CDN asset or an older release with the same version fails.
export async function verifyRelease({version, base = publicBase, local = false, fetchImpl = globalThis.fetch}) {
  const build = await buildPwa();
  requireCurrent(build);
  if (version !== build.version) throw new Error('Requested version does not match checkout');
  const checks = new Map([...build.entries, ['sw.js', sha256(build.stamped)]]);
  for (const path of ['./', 'index.html', 'manifest.json', 'src/app.mjs?v=' + version]) {
    if (!checks.has(path)) throw new Error('Missing shell asset ' + path);
  }
  const root = local ? checkout : new URL(base.endsWith('/') ? base : base + '/');
  const failures = [];
  const jobs = checks.entries();
  async function checkAssets() {
    for (const [asset, expected] of jobs) {
      try {
        let bytes;
        if (local) {
          bytes = await readFile(new URL(asset === './' ? 'index.html' : asset, root));
        } else {
          const response = await fetchImpl(new URL(asset, root), {
            cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
          });
          if (!response.ok || response.redirected) throw new Error('HTTP ' + response.status);
          const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
          if ((/\.m?js(\?|$)/.test(asset) && !/^(application|text)\/(java|ecma)script$/.test(mime))
              || (/\.css(\?|$)/.test(asset) && mime !== 'text/css')) throw new Error('invalid MIME');
          bytes = Buffer.from(await response.arrayBuffer());
        }
        if (sha256(bytes) !== expected) throw new Error('SHA-256 mismatch');
        if (asset === 'index.html' && !bytes.includes('src/app.mjs?v=' + version)) throw new Error('bootstrap mismatch');
        if (asset === 'src/app.mjs?v=' + version && !bytes.includes(`APP_VERSION = '${version}'`)) throw new Error('version mismatch');
      } catch (error) {
        failures.push(asset + ' · ' + error.message);
      }
    }
  }
  await Promise.all(Array.from({length: 6}, checkAssets));
  if (failures.length) throw new Error(failures.sort().join('\n'));
  return {count: checks.size, id: build.id};
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2);
  const option = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
  const version = option('--version');
  const local = args.includes('--local');
  if (!/^\d+\.\d+\.\d+$/.test(version) || (local && args.includes('--base'))) {
    console.error('Usage: node scripts/verify-release-readback.mjs --version X.Y.Z [--local | --base URL]');
    process.exitCode = 2;
  } else {
    try {
      const {count, id} = await verifyRelease({version, base: option('--base'), local});
      console.log(`PASS ${local ? 'local' : 'HTTP'} readback v${version} · ${count} files · SHA-256 ${id}`);
    } catch (error) {
      console.error('FAIL ' + error.message);
      process.exitCode = 1;
    }
  }
}
