import { compileCustomFilterList } from './custom-list-compiler.js';
import { parseProceduralSelector } from './procedural-parser.js';
import { RULE_PRIORITY, normalizeDomain } from './storage.js';

export const QUICK_FIXES_URL = 'https://ublockorigin.github.io/uAssets/filters/quick-fixes.txt';
export const QUICK_FIXES_STORAGE_KEY = 'shadowBlockerQuickFixes';

/**
 * Extracts live-updatable network rules, procedural rules, and safe JSON/timer
 * hints for YouTube from upstream uAssets quick-fixes.txt without eval or full rebuild.
 */
export function parseQuickFixesText(rawText) {
  const networkCompiled = compileCustomFilterList(rawText, {
    maxNetworkRules: 450,
    maxCosmeticGeneric: 150,
  });

  const networkRules = networkCompiled.networkRules.map((rule) => ({
    ...rule,
    priority: rule.action?.type === 'allow' ? RULE_PRIORITY.QUICK_FIXES + 100 : RULE_PRIORITY.QUICK_FIXES,
  }));

  const proceduralDomains = {};
  let proceduralCount = 0;
  const extraPruneKeys = new Set();
  let nanoTimerHint = null;

  const lines = (rawText || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('!') || line.startsWith('[')) continue;

    if (line.includes('youtube.com##+js(')) {
      const nanoMatch = line.match(/\+js\(\s*nano-stb\s*,[^,]*,\s*(\d+)\s*,\s*([\d.]+)/i);
      if (nanoMatch) {
        const delayMs = Number(nanoMatch[1]);
        const factor = Number(nanoMatch[2]);
        if (Number.isFinite(delayMs) && delayMs >= 5000 && Number.isFinite(factor) && factor > 0 && factor < 1) {
          nanoTimerHint = {
            minDelayMs: Math.max(5000, delayMs - 2000),
            maxDelayMs: delayMs + 3000,
            factor,
          };
        }
      }

      if (line.includes('json-prune')) {
        const pruneMatch = line.match(/\+js\(\s*json-prune[^,]*,\s*([^,)]+)/i);
        const prunePart = pruneMatch?.[1] || '';
        for (const tok of prunePart.trim().split(/\s+/)) {
          const leaf = tok.split('.').pop()?.trim();
          if (leaf && /^[a-zA-Z0-9_]+$/.test(leaf) && leaf !== 'legacyImportant') {
            extraPruneKeys.add(leaf);
          }
        }
      }
      continue;
    }

    if (line.includes('#?#') || line.includes(':style(') || line.includes(':remove-attr(') || line.includes(':has-text(')) {
      const sep = line.includes('#?#') ? '#?#' : '##';
      const idx = line.indexOf(sep);
      if (idx <= 0) continue;
      const domPart = line.slice(0, idx).trim();
      const bodyPart = line.slice(idx + sep.length).trim();
      const parsed = parseProceduralSelector(bodyPart);
      if (!parsed) continue;
      for (const rawDom of domPart.split(',')) {
        const dom = normalizeDomain(rawDom.trim());
        if (!dom) continue;
        if (!proceduralDomains[dom]) proceduralDomains[dom] = [];
        proceduralDomains[dom].push(parsed);
        proceduralCount += 1;
      }
    }
  }

  return {
    lastSyncedAt: new Date().toISOString(),
    networkCount: networkRules.length,
    cosmeticCount:
      networkCompiled.cosmeticGeneric.length +
      Object.values(networkCompiled.cosmeticDomains).reduce((s, d) => s + (d.hide?.length ?? 0), 0),
    proceduralCount,
    networkRules,
    cosmeticGeneric: networkCompiled.cosmeticGeneric,
    cosmeticDomains: networkCompiled.cosmeticDomains,
    proceduralDomains,
    ytHints: {
      extraPruneKeys: [...extraPruneKeys],
      nanoTimerHint,
    },
    error: null,
  };
}

export async function getQuickFixesState() {
  if (!chrome.storage?.local) return null;
  const res = await chrome.storage.local.get(QUICK_FIXES_STORAGE_KEY);
  return res?.[QUICK_FIXES_STORAGE_KEY] ?? null;
}

export async function saveQuickFixesState(state) {
  if (!chrome.storage?.local) return state;
  await chrome.storage.local.set({ [QUICK_FIXES_STORAGE_KEY]: state });
  return state;
}
