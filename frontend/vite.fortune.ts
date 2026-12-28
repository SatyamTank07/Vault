import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * Changes a few lines of FortuneSheet, the spreadsheet:
 * - it writes unchecked HTML to the page, which would let a pasted or imported cell run code;
 * - a site opened from a cell could reach back into Vault's tab;
 * - it doesn't know Indian digit grouping, in formats or in what is typed;
 * - numbers stand on the left, text is in a serif font, and the sum of a selection fails for amounts;
 * - a filter covers one row instead of the table;
 * - it only pastes into cells after Ctrl+V, not from a menu;
 * - a sheet opens with no cell selected, and opening the list of sheets scrolls back to the top;
 * - it holds all its text in six languages, about 2 MB, of which Vault uses English.
 * An update that moves these lines fails here, rather than quietly losing the change.
 */

const pathOf = (file: string) => fileURLToPath(new URL(file, import.meta.url));
const source = (file: string) => JSON.stringify(pathOf(`./src/lib/pages/${file}`));

const isFortune = (id: string) => /@fortune-sheet\/(core|react)\/dist\/index(\.esm)?\.js/.test(id);

function replaceOnce(code: string, from: string, to: string): string {
  if (code.split(from).length !== 2) throw new Error(`FortuneSheet has changed; vite.fortune.ts no longer fits: ${from}`);
  return code.replace(from, () => to);
}

const DEFAULTS = [
  ['window.open(linkAddress);', 'window.open(linkAddress, "_blank", "noopener,noreferrer");'],
  ['  en: en,\n  zh: zh,\n  es: es,\n  "zh-TW": zh_tw,\n  hi: hi,\n  ru: ru\n', '  en: en\n'],
  ['var defaultValue = attr === "ht" ? "1" : "0";', 'var defaultValue = attr === "ht" ? (__isNumber(cell) ? "2" : "1") : "0";'],
  ['"".concat(fontarray[0], ",").concat(fontSet)', '\'-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, \'.concat(fontSet)'],
  // Pasting from a menu, as on a phone, would put the copied HTML in the cell as it is.
  ['if (selectionCache.isPasteAction) {', 'if (selectionCache.isPasteAction || ctx.luckysheetCellUpdate.length === 0) {'],
  // With one cell selected, a filter covered only that row. Excel takes the table around it.
  ['row: [curR, curR],', 'row: __tableRows(flowdata, curR, st_c || 0, ed_c),'],
  // The shown text of ₹1,250 isn't a number; its value is.
  [
    'var value = (_data$r$c2 = data[r][c]) === null || _data$r$c2 === void 0 ? void 0 : _data$r$c2.m;',
    'var value = data[r][c] ? (__isNumber(data[r][c]) ? data[r][c].v : data[r][c].m) : undefined;',
  ],
];

/** Its icons are dark grey, whatever the theme, and out of reach of our styles. */
const ICON_COLOR = /\b(fill|stroke): "(?:#525C6F|#535A68|#535B68|#394259|#424A59|#262A33|#272636|#666|black)"/g;

const SCROLL_RECORD = 'var r = context.sheetScrollRecord[draftCtx === null || draftCtx === void 0 ? void 0 : draftCtx.currentSheetId];';
const NO_SELECTION = 'draftCtx.luckysheet_select_save = undefined;';

/** Both a sheet's tab and its entry in the list put back where that sheet was. The tab does it here, and the list leaves it alone. */
function selectFirstCell(code: string): string {
  const parts = code.split(SCROLL_RECORD);
  if (parts.length !== 3 || !parts[1].includes(NO_SELECTION)) {
    throw new Error('FortuneSheet has changed; vite.fortune.ts no longer finds how a sheet is opened.');
  }
  const [before, tab, list] = parts;
  return `${before}${SCROLL_RECORD}${tab.replace(NO_SELECTION, 'draftCtx.luckysheet_select_save = __firstCell(draftCtx);')}return;${list}
function __firstCell(ctx) {
  var sheet = ctx.luckysheetfile.find(function (file) { return file.id === ctx.currentSheetId; });
  var merged = sheet && sheet.config && sheet.config.merge && sheet.config.merge["0_0"];
  return __normalizeSelection(ctx, [{ row: [0, merged ? merged.rs - 1 : 0], column: [0, merged ? merged.cs - 1 : 0], row_focus: 0, column_focus: 0 }]);
}
`;
}

const patched = {
  name: 'vault:fortune-sheet',
  transform(code: string, id: string) {
    if (!isFortune(id)) return null;
    let result = code
      .replace(/([\w$.]+)\.innerHTML = (.+);$/gm, '__setHtml($1, $2);')
      .replace(/([\w$.]+)\.outerHTML = (.+);$/gm, '__setOuterHtml($1, $2);');
    if (/(inner|outer)HTML\s*\+?=[^=]|insertAdjacentHTML|dangerouslySetInnerHTML/.test(result) || !result.includes('__setHtml(')) {
      throw new Error('FortuneSheet has changed; vite.fortune.ts no longer catches all the HTML it writes.');
    }
    let imports = `import { setHtml as __setHtml, setOuterHtml as __setOuterHtml } from ${source('safeHtml.ts')};\n`;
    if (id.includes('/core/')) {
      imports += `import { formatWith as __formatWith, isNumber as __isNumber, tableRows as __tableRows, readAmount as __readAmount, RUPEES as __RUPEES } from ${source('sheetFormat.ts')};\n`;
      result = replaceOnce(
        result,
        'function update(fmt, v) {',
        'function update(fmt, v) {\n  return __formatWith(__update, fmt, v);\n}\nfunction __update(fmt, v) {',
      );
      result = replaceOnce(
        result,
        'function genarate(value) {',
        'function genarate(value) {\n  var amount = __readAmount(__update, value);\n  if (amount) return amount;',
      );
      for (const [from, to] of DEFAULTS) result = replaceOnce(result, from, to);
      result = replaceOnce(result, '"".concat(currency, " #.00")', '__RUPEES');
    } else {
      imports += "import { normalizeSelection as __normalizeSelection } from '@fortune-sheet/core';\n";
      result = selectFirstCell(result).replace(ICON_COLOR, '$1: "currentColor"');
    }
    return { code: imports + result, map: null };
  },
};

/** The dev server keeps its bundled packages until the name of a plugin changes. */
function fingerprint(): string {
  const hash = createHash('sha256');
  for (const file of ['./vite.fortune.ts', './src/lib/pages/safeHtml.ts', './src/lib/pages/sheetFormat.ts']) hash.update(readFileSync(pathOf(file)));
  return hash.digest('hex').slice(0, 8);
}

export function fortuneSheet(): Plugin[] {
  return [
    {
      name: `vault:fortune-sheet-dev-${fingerprint()}`,
      // The dev server bundles packages apart from the plugin below.
      config: () => ({ optimizeDeps: { rolldownOptions: { plugins: [patched] } } }),
    },
    { ...patched, apply: 'build' },
  ];
}
