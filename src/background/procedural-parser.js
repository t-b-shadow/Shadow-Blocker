export const UNSUPPORTED_COSMETIC_PATTERN = /(?::-abp-|:has-text\(|:matches-css|:matches-path|:matches-attr|:upward\(|:xpath\(|:remove\(|:style\(|:remove-attr\(|:nth-ancestor\(|:watch-attr\(|\[-\w+-|\$\$|\{\s*remove:)/i;

export const PROC_OP_NAMES = [
  ':has-text(',
  ':-abp-contains(',
  ':upward(',
  ':matches-css(',
  ':remove-attr(',
  ':remove(',
  ':style(',
  ':has(',
  ':-abp-has(',
];

/**
 * Parses a balanced argument starting at the opening '(' index `openIdx`.
 */
export function readBalancedParens(str, openIdx) {
  if (str[openIdx] !== '(') return null;
  let depth = 0;
  let quote = null;
  for (let i = openIdx; i < str.length; i += 1) {
    const ch = str[i];
    if (quote) {
      if (ch === '\\' && i + 1 < str.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        return { arg: str.slice(openIdx + 1, i), endIdx: i };
      }
    }
  }
  return null;
}

/**
 * Validates and normalizes a text matcher (literal substring or `/regex/flags`).
 */
export function parseTextPattern(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && trimmed.lastIndexOf('/') > 0) {
    const lastSlash = trimmed.lastIndexOf('/');
    const pattern = trimmed.slice(1, lastSlash);
    const flags = trimmed.slice(lastSlash + 1);
    try {
      new RegExp(pattern, flags);
      return { isRegex: true, pattern, flags };
    } catch {
      return null;
    }
  }
  const unquoted = (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  )
    ? trimmed.slice(1, -1)
    : trimmed;
  return unquoted ? { isRegex: false, text: unquoted } : null;
}

function isSafeCssDeclList(rawCss) {
  const css = typeof rawCss === 'string' ? rawCss.trim() : '';
  if (!css || css.length > 400) return false;
  if (/[{}\n\r<>\\]/.test(css)) return false;
  if (/(?:expression\s*\(|javascript:|@import|url\s*\()/i.test(css)) return false;
  return css.includes(':');
}

/**
 * Parses a procedural or extended CSS selector (`:has-text`, `:upward`, `:remove`,
 * `:matches-css`, `:has`, `:style`, `:remove-attr`) into `{ baseSelector, ops }`
 * or null if invalid/unsupported.
 */
export function parseProceduralSelector(rawBody) {
  const body = rawBody?.trim();
  if (!body || body.length > 600) return null;

  let firstIdx = -1;
  for (const tok of PROC_OP_NAMES) {
    const idx = body.indexOf(tok);
    if (idx !== -1 && (firstIdx === -1 || idx < firstIdx)) {
      firstIdx = idx;
    }
  }
  if (firstIdx <= 0) return null;

  const baseSelector = body.slice(0, firstIdx).trim();
  if (!baseSelector || baseSelector.endsWith('>') || baseSelector.endsWith('+')) {
    return null;
  }

  let cursor = firstIdx;
  const ops = [];

  while (cursor < body.length) {
    const rest = body.slice(cursor);
    const matchedTok = PROC_OP_NAMES.find((tok) => rest.startsWith(tok));
    if (!matchedTok) return null;

    const openIdx = cursor + matchedTok.length - 1;
    const balanced = readBalancedParens(body, openIdx);
    if (!balanced) return null;

    const arg = balanced.arg.trim();
    if (matchedTok === ':has-text(' || matchedTok === ':-abp-contains(') {
      const matcher = parseTextPattern(arg);
      if (!matcher) return null;
      ops.push({ type: 'has-text', matcher });
    } else if (matchedTok === ':upward(') {
      if (/^\d+$/.test(arg)) {
        const steps = Number(arg);
        if (steps < 1 || steps > 15) return null;
        ops.push({ type: 'upward', steps });
      } else if (arg) {
        ops.push({ type: 'upward', selector: arg });
      } else {
        return null;
      }
    } else if (matchedTok === ':remove(') {
      ops.push({ type: 'remove' });
    } else if (matchedTok === ':style(') {
      if (!isSafeCssDeclList(arg)) return null;
      ops.push({ type: 'style', cssText: arg });
    } else if (matchedTok === ':remove-attr(') {
      const matcher = parseTextPattern(arg);
      if (!matcher) return null;
      if (!matcher.isRegex && !/^[a-zA-Z_:][a-zA-Z0-9_.:-]*$/.test(matcher.text)) {
        return null;
      }
      ops.push({ type: 'remove-attr', matcher });
    } else if (matchedTok === ':matches-css(') {
      const colonIdx = arg.indexOf(':');
      if (colonIdx <= 0) return null;
      ops.push({
        type: 'matches-css',
        prop: arg.slice(0, colonIdx).trim(),
        value: arg.slice(colonIdx + 1).trim(),
      });
    } else if (matchedTok === ':has(' || matchedTok === ':-abp-has(') {
      const innerTextIdx = arg.indexOf(':has-text(') !== -1
        ? arg.indexOf(':has-text(')
        : arg.indexOf(':-abp-contains(');
      if (innerTextIdx !== -1) {
        const innerSel = arg.slice(0, innerTextIdx).trim();
        const innerOpen = arg.indexOf('(', innerTextIdx);
        const innerBal = readBalancedParens(arg, innerOpen);
        if (!innerSel || !innerBal || innerBal.endIdx !== arg.length - 1) return null;
        const matcher = parseTextPattern(innerBal.arg);
        if (!matcher) return null;
        ops.push({ type: 'has', selector: innerSel, matcher });
      } else if (arg && !UNSUPPORTED_COSMETIC_PATTERN.test(arg)) {
        ops.push({ type: 'has', selector: arg });
      } else {
        return null;
      }
    }

    cursor = balanced.endIdx + 1;
  }

  return ops.length > 0 ? { baseSelector, ops } : null;
}
