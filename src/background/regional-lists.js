export const REGIONAL_PRESETS = [
  {
    id: 'de',
    langPrefixes: ['de'],
    label: 'German (EasyList Germany)',
    name: 'EasyList Germany',
    url: 'https://easylist-downloads.adblockplus.org/easylistgermany.txt',
  },
  {
    id: 'fr',
    langPrefixes: ['fr'],
    label: 'French (Liste FR)',
    name: 'Liste FR',
    url: 'https://easylist-downloads.adblockplus.org/liste_fr.txt',
  },
  {
    id: 'es',
    langPrefixes: ['es', 'pt'],
    label: 'Spanish / Portuguese (EasyList Spanish)',
    name: 'EasyList Spanish',
    url: 'https://easylist-downloads.adblockplus.org/easylistspanish.txt',
  },
  {
    id: 'ru',
    langPrefixes: ['ru', 'uk', 'be', 'kk'],
    label: 'Russian / Ukrainian (RuAdList)',
    name: 'RuAdList',
    url: 'https://easylist-downloads.adblockplus.org/ruadlist.txt',
  },
  {
    id: 'it',
    langPrefixes: ['it'],
    label: 'Italian (EasyList Italy)',
    name: 'EasyList Italy',
    url: 'https://easylist-downloads.adblockplus.org/easylistitaly.txt',
  },
  {
    id: 'nl',
    langPrefixes: ['nl'],
    label: 'Dutch (EasyList Dutch)',
    name: 'EasyList Dutch',
    url: 'https://easylist-downloads.adblockplus.org/easylistdutch.txt',
  },
  {
    id: 'zh',
    langPrefixes: ['zh'],
    label: 'Chinese (EasyList China)',
    name: 'EasyList China',
    url: 'https://easylist-downloads.adblockplus.org/easylistchina.txt',
  },
];

/**
 * Returns a matching regional preset for a BCP-47 browser language tag (e.g. "de-DE"),
 * or null if English / unsupported.
 */
export function recommendRegionalPreset(locale, existingSubscriptions = []) {
  const tag = typeof locale === 'string' ? locale.trim().toLowerCase() : '';
  if (!tag || tag.startsWith('en')) return null;

  const base = tag.split('-')[0];
  const preset = REGIONAL_PRESETS.find((item) => item.langPrefixes.includes(base));
  if (!preset) return null;

  const alreadyAdded = existingSubscriptions.some((sub) => sub?.url === preset.url);
  return alreadyAdded ? null : preset;
}
