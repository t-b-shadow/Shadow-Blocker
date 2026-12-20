import fs from 'node:fs/promises';
import path from 'node:path';
import {
  SUPPORTED_TARGETS,
  buildTargetManifest,
  resolvePlatformDirName,
} from './manifest-builder.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DIST_ROOT = path.join(ROOT_DIR, 'dist');
const SHARED_ASSETS = ['icons', 'resources', 'rulesets', 'src'];

export async function buildTargetDist(target) {
  const platformDir = resolvePlatformDirName(target);
  const targetOutDir = path.join(DIST_ROOT, target);

  await fs.rm(targetOutDir, { recursive: true, force: true });
  await fs.mkdir(targetOutDir, { recursive: true });

  for (const entry of SHARED_ASSETS) {
    await fs.cp(path.join(ROOT_DIR, entry), path.join(targetOutDir, entry), { recursive: true });
  }

  // Overwrite target adapter directly so each build carries only its own platform implementation
  await fs.copyFile(
    path.join(ROOT_DIR, platformDir, 'platform.js'),
    path.join(targetOutDir, 'src', 'platform', 'target.js'),
  );

  const manifest = await buildTargetManifest(target);
  await fs.writeFile(
    path.join(targetOutDir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );

  console.log(`Assembled ${target} extension at ${targetOutDir}`);
  return targetOutDir;
}

export async function buildDist({ targets = ['chrome', 'firefox'] } = {}) {
  await fs.mkdir(DIST_ROOT, { recursive: true });
  const results = {};
  for (const target of targets) {
    results[target] = await buildTargetDist(target);
  }
  return results;
}

function parseTargetsArg(argv) {
  const targetArg = argv.find((a) => a.startsWith('--target='));
  if (!targetArg) return ['chrome', 'firefox'];
  const val = targetArg.split('=')[1];
  if (val === 'all') return [...SUPPORTED_TARGETS];
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const targets = parseTargetsArg(process.argv.slice(2));
  await buildDist({ targets });
}
