import fs from 'node:fs/promises';
import path from 'node:path';
import {
  SUPPORTED_TARGETS,
  buildTargetManifest,
  resolvePlatformDirName,
} from './manifest-builder.mjs';
import { sanitizeDnrRulesForPlatform } from '../src/background/filter-utils.js';
import { UNSUPPORTED_DNR_RESOURCE_TYPES as CHROME_UNSUPPORTED_TYPES } from '../chrome/platform.js';
import { UNSUPPORTED_DNR_RESOURCE_TYPES as FIREFOX_UNSUPPORTED_TYPES } from '../firefox/platform.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DIST_ROOT = path.join(ROOT_DIR, 'dist');
const SHARED_ASSETS = ['icons', 'resources', 'rulesets', 'src'];
const STATIC_RULESET_FILES = ['ads', 'privacy', 'annoyances', 'security', 'redirects'];
const FIREFOX_MAX_JSON_BYTES = 4_000_000; // Strictly below AMO addons-linter 5 MB per-file parser limit

function getUnsupportedResourceTypesForPlatform(platformDir) {
  if (platformDir === 'firefox') return FIREFOX_UNSUPPORTED_TYPES;
  return CHROME_UNSUPPORTED_TYPES;
}

function splitRulesByByteBudget(rules, maxBytes) {
  if (!Array.isArray(rules) || rules.length === 0) return [[]];
  const chunks = [];
  let current = [];
  let currentBytes = 2; // '[' + ']'

  for (const rule of rules) {
    const serialized = JSON.stringify(rule);
    const entryBytes = Buffer.byteLength(serialized, 'utf8') + (current.length > 0 ? 1 : 0);
    if (current.length > 0 && currentBytes + entryBytes > maxBytes) {
      chunks.push(current);
      current = [rule];
      currentBytes = 2 + Buffer.byteLength(serialized, 'utf8');
    } else {
      current.push(rule);
      currentBytes += entryBytes;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

async function prepareTargetRulesets(outDir, platformDir) {
  const unsupportedTypes = getUnsupportedResourceTypesForPlatform(platformDir);
  const shardByBytes = platformDir === 'firefox';
  if ((!Array.isArray(unsupportedTypes) || unsupportedTypes.length === 0) && !shardByBytes) {
    return null;
  }

  const rulesetsDir = path.join(outDir, 'rulesets');
  const metaPath = path.join(rulesetsDir, 'meta.json');
  const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
  let totalRules = 0;
  const manifestRuleResources = [];

  for (const name of STATIC_RULESET_FILES) {
    const filePath = path.join(rulesetsDir, `${name}.json`);
    const rawRules = JSON.parse(await fs.readFile(filePath, 'utf8'));
    const sanitized = sanitizeDnrRulesForPlatform(rawRules, unsupportedTypes);

    if (shardByBytes) {
      const chunks = splitRulesByByteBudget(sanitized, FIREFOX_MAX_JSON_BYTES);
      for (let i = 0; i < chunks.length; i += 1) {
        const shardId = i === 0 ? name : `${name}_${i + 1}`;
        const shardRelPath = `rulesets/${shardId}.json`;
        await fs.writeFile(path.join(outDir, shardRelPath), JSON.stringify(chunks[i]));
        manifestRuleResources.push({
          id: shardId,
          enabled: true,
          path: shardRelPath,
        });
      }
    } else {
      await fs.writeFile(filePath, JSON.stringify(sanitized));
    }

    if (meta.rulesets?.[name]) {
      meta.rulesets[name].rules = sanitized.length;
    }
    totalRules += sanitized.length;
  }

  meta.totalRules = totalRules;
  await fs.writeFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');

  if (shardByBytes && manifestRuleResources.length > 10) {
    throw new Error(`Sharded rulesets (${manifestRuleResources.length}) exceed MV3 10-enabled-rulesets limit`);
  }
  return shardByBytes ? manifestRuleResources : null;
}

export async function buildTargetDist(target) {
  const platformDir = resolvePlatformDirName(target);
  const targetOutDir = path.join(DIST_ROOT, target);

  await fs.rm(targetOutDir, { recursive: true, force: true });
  await fs.mkdir(targetOutDir, { recursive: true });

  for (const entry of SHARED_ASSETS) {
    await fs.cp(path.join(ROOT_DIR, entry), path.join(targetOutDir, entry), { recursive: true });
  }

  const shardedResources = await prepareTargetRulesets(targetOutDir, platformDir);

  // Overwrite target adapter directly so each build carries only its own platform implementation
  await fs.copyFile(
    path.join(ROOT_DIR, platformDir, 'platform.js'),
    path.join(targetOutDir, 'src', 'platform', 'target.js'),
  );

  const manifest = await buildTargetManifest(target);
  if (shardedResources) {
    manifest.declarative_net_request = { rule_resources: shardedResources };
  }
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
