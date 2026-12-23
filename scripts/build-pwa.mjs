#!/usr/bin/env node
// Offline build stamp. Only sw.js is updated, and only on an explicit --write.
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {runInNewContext} from 'node:vm';

const root = new URL('../', import.meta.url);
const worker = new URL('sw.js', root);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const stamp = (source, key, value) => {
  const pattern = new RegExp(`^const ${key} = '[a-f0-9]*';$`, 'm');
  if (!pattern.test(source)) throw new Error('Missing worker constant ' + key);
  return source.replace(pattern, `const ${key} = '${value}';`);
};

export async function buildPwa() {
  const source = await readFile(worker, 'utf8');
  const version = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8')).version;
  // Use the checkout's actual worker path resolution without running install, fetch or any network code.
  const {paths, cache} = runInNewContext(source + '\n({paths:SHELL_PATHS,cache:CACHE_NAME})', {
    URL, self: {registration: {scope: 'https://build.invalid/zos-workbench/'}, addEventListener() {}},
  }, {timeout: 1000});
  if (!/^\d+\.\d+\.\d+$/.test(version) || cache !== 'zos-workbench-v' + version) {
    throw new Error('PWA manifest and worker version mismatch');
  }
  if (new Set(paths).size !== paths.length) throw new Error('Duplicate precache asset');
  const entries = await Promise.all(paths.map(async path => {
    const file = path === './' ? 'index.html' : path.split('?')[0];
    if (!/^(?:index\.html|manifest\.json|(?:assets|icons|src)\/[A-Za-z0-9_./-]+)$/.test(file)
        || file.includes('..') || (path.includes('?') && path !== file + '?v=' + version)) {
      throw new Error('Unexpected precache path ' + path);
    }
    return [path, sha256(await readFile(new URL(file, root)))];
  }));
  const shell = sha256(JSON.stringify(entries));
  const normalized = stamp(stamp(source, 'SHELL_SHA256', shell), 'BUILD_ID', '');
  const id = sha256(normalized);
  const stamped = stamp(normalized, 'BUILD_ID', id);
  return {id, version, entries, stamped, current: source === stamped};
}

export function requireCurrent(build) {
  if (!build.current) throw new Error('PWA fingerprint is stale. Run node scripts/build-pwa.mjs --write');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const build = await buildPwa();
  if (process.argv.includes('--write') && existsSync(new URL('.git', root))) {
    const prior = execFileSync('git', ['show', 'HEAD:sw.js'], {cwd:root, encoding:'utf8'});
    if (prior !== build.stamped && prior.includes("const CACHE_NAME = 'zos-workbench-v" + build.version + "';")) {
      throw new Error('Change the release version and module URLs before replacing a published shell.');
    }
  }
  if (process.argv.includes('--write') && !build.current) await writeFile(worker, build.stamped);
  else requireCurrent(build);
  console.log(`PASS v${build.version} · ${build.entries.length} assets · SHA-256 ${build.id}`);
}
