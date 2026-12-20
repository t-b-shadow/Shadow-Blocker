import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { COMPACT_RULE_BUDGETS, trimRulesForCompactBudget } from './compile-rules.mjs';
import { buildDist, buildTargetDist } from './pack-dist.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DIST_ROOT = path.join(ROOT_DIR, 'dist');
const RELEASE_DIR = path.join(ROOT_DIR, 'release');
const RULESETS_DIR = path.join(ROOT_DIR, 'rulesets');
const RESOURCES_DIR = path.join(ROOT_DIR, 'resources');
const CACHE_LISTS_DIR = path.join(ROOT_DIR, '.cache', 'lists');

async function snapshotDir(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const map = new Map();
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    map.set(entry.name, await fs.readFile(path.join(dir, entry.name)));
  }
  return map;
}

async function restoreDir(dir, map) {
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  for (const [name, buf] of map.entries()) {
    await fs.writeFile(path.join(dir, name), buf);
  }
}

async function sha256File(filePath) {
  const data = await fs.readFile(filePath);
  return crypto.createHash('sha256').update(data).digest('hex');
}

function createZipFromDir(sourceDir, outZipPath) {
  execFileSync('zip', ['-r', '-q', outZipPath, '.'], {
    cwd: sourceDir,
    stdio: 'inherit',
  });
}

async function hasCachedLists() {
  try {
    const entries = await fs.readdir(CACHE_LISTS_DIR);
    return entries.some((name) => name.endsWith('.txt'));
  } catch {
    return false;
  }
}

async function buildCompactRulesetsInPlace() {
  if (await hasCachedLists()) {
    execFileSync(process.execPath, [path.join(ROOT_DIR, 'build', 'compile-rules.mjs'), '--compact'], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
    });
    return;
  }

  const metaPath = path.join(RULESETS_DIR, 'meta.json');
  const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
  let totalRules = 0;

  for (const [name, budget] of Object.entries(COMPACT_RULE_BUDGETS)) {
    const rulesetPath = path.join(RULESETS_DIR, `${name}.json`);
    const rules = JSON.parse(await fs.readFile(rulesetPath, 'utf8'));
    const trimmed = trimRulesForCompactBudget(rules, budget);
    await fs.writeFile(rulesetPath, JSON.stringify(trimmed));
    if (meta.rulesets?.[name]) {
      meta.rulesets[name].rules = trimmed.length;
    }
    totalRules += trimmed.length;
  }
  totalRules += meta.rulesets?.redirects?.rules ?? 0;
  meta.compactMode = true;
  meta.totalRules = totalRules;
  await fs.writeFile(metaPath, JSON.stringify(meta, null, 2));
}

export async function packageRelease() {
  const pkg = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const commonManifest = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'manifest.common.json'), 'utf8'));

  if (pkg.version !== commonManifest.version) {
    throw new Error(`Version mismatch: package.json (${pkg.version}) != manifest.common.json (${commonManifest.version})`);
  }

  const v = pkg.version;
  const chromeDevZip = `shadow-blocker-v${v}-chrome-dev.zip`;
  const firefoxFullZip = `shadow-blocker-v${v}-firefox-full.zip`;
  const chromeCwsZip = `shadow-blocker-v${v}-chrome-cws.zip`;
  const firefoxCompactZip = `shadow-blocker-v${v}-firefox-compact.zip`;

  const rulesetsBackup = await snapshotDir(RULESETS_DIR);
  const resourcesBackup = await snapshotDir(RESOURCES_DIR);

  await fs.rm(RELEASE_DIR, { recursive: true, force: true });
  await fs.mkdir(RELEASE_DIR, { recursive: true });

  try {
    // 1. Full ~191k ruleset archives (Chrome Developer Mode + Firefox Full)
    await buildDist({ targets: ['chrome', 'firefox'] });
    createZipFromDir(path.join(DIST_ROOT, 'chrome'), path.join(RELEASE_DIR, chromeDevZip));
    createZipFromDir(path.join(DIST_ROOT, 'firefox'), path.join(RELEASE_DIR, firefoxFullZip));

    // 2. Compact <30k archives (Chrome Web Store without DNR feedback + Firefox Compact)
    await buildCompactRulesetsInPlace();
    await buildTargetDist('chrome-cws');
    await buildTargetDist('firefox');
    createZipFromDir(path.join(DIST_ROOT, 'chrome-cws'), path.join(RELEASE_DIR, chromeCwsZip));
    createZipFromDir(path.join(DIST_ROOT, 'firefox'), path.join(RELEASE_DIR, firefoxCompactZip));

    const archiveNames = [chromeDevZip, chromeCwsZip, firefoxFullZip, firefoxCompactZip];
    const checksumLines = [];
    for (const fileName of archiveNames) {
      const digest = await sha256File(path.join(RELEASE_DIR, fileName));
      checksumLines.push(`${digest}  ${fileName}`);
    }
    await fs.writeFile(path.join(RELEASE_DIR, 'SHA256SUMS.txt'), `${checksumLines.join('\n')}\n`, 'utf8');

    console.log(`Created release archives in ${RELEASE_DIR}:`);
    for (const line of checksumLines) {
      console.log(`  ${line}`);
    }
  } finally {
    await restoreDir(RULESETS_DIR, rulesetsBackup);
    await restoreDir(RESOURCES_DIR, resourcesBackup);
    await buildDist({ targets: ['chrome', 'firefox'] });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await packageRelease();
}
