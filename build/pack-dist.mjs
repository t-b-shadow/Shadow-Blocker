import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const INCLUDE_ENTRIES = ['manifest.json', 'icons', 'resources', 'rulesets', 'src'];

export async function buildDist() {
  await fs.rm(DIST_DIR, { recursive: true, force: true });
  await fs.mkdir(DIST_DIR, { recursive: true });

  for (const entry of INCLUDE_ENTRIES) {
    const src = path.join(ROOT_DIR, entry);
    const dst = path.join(DIST_DIR, entry);
    await fs.cp(src, dst, { recursive: true });
  }
  console.log(`Assembled clean unpacked extension at ${DIST_DIR}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await buildDist();
}
