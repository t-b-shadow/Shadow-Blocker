import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

export const SUPPORTED_TARGETS = ['chrome', 'chrome-cws', 'firefox'];

export function resolvePlatformDirName(target) {
  if (target === 'chrome' || target === 'chrome-cws') return 'chrome';
  if (target === 'firefox') return 'firefox';
  throw new Error(`Unsupported build target "${target}". Expected one of: ${SUPPORTED_TARGETS.join(', ')}`);
}

export async function buildTargetManifest(target = 'chrome') {
  const platformName = resolvePlatformDirName(target);
  const [commonRaw, overlayRaw] = await Promise.all([
    fs.readFile(path.join(ROOT_DIR, 'manifest.common.json'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, platformName, 'manifest.json'), 'utf8'),
  ]);

  const base = JSON.parse(commonRaw);
  const overlay = JSON.parse(overlayRaw);

  const permissionSet = new Set([
    ...(Array.isArray(base.permissions) ? base.permissions : []),
    ...(Array.isArray(overlay.extraPermissions) ? overlay.extraPermissions : []),
  ]);

  if (target === 'chrome-cws' && Array.isArray(overlay.cwsStripPermissions)) {
    for (const stripPerm of overlay.cwsStripPermissions) {
      permissionSet.delete(stripPerm);
    }
  }

  const merged = {
    ...base,
    ...(overlay.manifestOverrides || {}),
    permissions: [...permissionSet],
  };

  return merged;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = process.argv.find((a) => a.startsWith('--target='));
  const target = arg ? arg.split('=')[1] : 'chrome';
  const manifest = await buildTargetManifest(target);
  console.log(JSON.stringify(manifest, null, 2));
}
