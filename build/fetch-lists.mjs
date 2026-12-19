import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const SOURCES_PATH = path.join(ROOT_DIR, 'build', 'sources.json');
const CACHE_DIR = path.join(ROOT_DIR, '.cache', 'lists');

async function fetchText(url, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'ShadowBlocker-DevBuild/1.0',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAllLists({ offline = false } = {}) {
  const raw = await fs.readFile(SOURCES_PATH, 'utf8');
  const config = JSON.parse(raw);
  await fs.mkdir(CACHE_DIR, { recursive: true });

  for (const [category, spec] of Object.entries(config.categories)) {
    for (const list of spec.lists) {
      const destPath = path.join(CACHE_DIR, `${category}-${list.id}.txt`);
      if (offline) {
        await fs.access(destPath);
        console.log(`[offline] Using cached ${list.name} -> ${path.relative(ROOT_DIR, destPath)}`);
        continue;
      }

      try {
        console.log(`Downloading ${list.name} (${list.url})...`);
        const content = await fetchText(list.url);
        await fs.writeFile(destPath, content, 'utf8');
        const lineCount = content.split(/\r?\n/).length;
        console.log(`  Saved ${lineCount} lines -> ${path.relative(ROOT_DIR, destPath)}`);
      } catch (err) {
        try {
          await fs.access(destPath);
          console.warn(`  Warning: fetch failed (${err.message}); falling back to cached ${destPath}`);
        } catch {
          throw new Error(`Failed to fetch ${list.name} and no cached copy exists: ${err.message}`);
        }
      }
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const offline = process.argv.includes('--offline');
  await fetchAllLists({ offline });
}
