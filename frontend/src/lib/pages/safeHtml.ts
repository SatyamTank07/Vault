/**
 * FortuneSheet builds HTML out of cell text and out of whatever is pasted, and puts it on the page
 * unchecked: `<img onerror=…>` in a copied table or an imported file would run as Vault. The build
 * sends all of those writes here instead (vite.fortune.ts), so only plain formatting gets through.
 */

const KEPT = new Set([
  'A', 'B', 'BR', 'COL', 'COLGROUP', 'DIV', 'EM', 'FONT', 'I', 'P', 'S', 'SPAN', 'STRIKE', 'STRONG', 'SUB', 'SUP',
  'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'U',
]);
/** Others make way for what's inside them; these go with it. */
const DROPPED = new Set(['BASE', 'EMBED', 'IFRAME', 'LINK', 'META', 'NOSCRIPT', 'OBJECT', 'SCRIPT', 'STYLE', 'TEMPLATE', 'TITLE']);
const ATTRIBUTES = new Set(['class', 'colspan', 'dir', 'height', 'id', 'index', 'rangeindex', 'rowspan', 'style', 'width']);
/** Styles that load something or cover the page. A backslash can spell either in disguise. */
const UNSAFE_STYLE = /url|image|import|expression|position|\\/i;

function clean(parent: ParentNode, keepStyles: boolean) {
  for (const node of [...parent.childNodes]) {
    if (node.nodeType === Node.TEXT_NODE) continue;
    if (!(node instanceof Element) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
      node.remove();
      continue;
    }
    if (node.tagName === 'STYLE' && keepStyles) {
      node.textContent = (node.textContent ?? '').replace(/@import[^;]*;?|url\([^)]*\)?/gi, '');
      continue;
    }
    if (DROPPED.has(node.tagName)) {
      node.remove();
      continue;
    }
    clean(node, keepStyles);
    if (!KEPT.has(node.tagName)) {
      node.replaceWith(...node.childNodes);
      continue;
    }
    for (const { name, value } of [...node.attributes]) {
      if (!ATTRIBUTES.has(name) || (name === 'style' && UNSAFE_STYLE.test(value))) node.removeAttribute(name);
    }
  }
}

function safeNodes(html: unknown, keepStyles: boolean): ChildNode[] {
  // Nothing loads or runs inside a template.
  const template = document.createElement('template');
  template.innerHTML = String(html ?? '');
  clean(template.content, keepStyles);
  return [...template.content.childNodes];
}

export function setHtml(element: Element, html: unknown) {
  // Excel puts its formatting in a style sheet, which FortuneSheet reads from an element that isn't on the page.
  element.replaceChildren(...safeNodes(html, !element.isConnected));
}

export function setOuterHtml(element: Element, html: unknown) {
  element.replaceWith(...safeNodes(html, false));
}
