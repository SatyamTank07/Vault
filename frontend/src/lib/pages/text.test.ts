import { describe, expect, it } from 'vitest';
import type { Page } from './store';
import { formatWhen, highlight, htmlBlocks, searchPages, type Block } from './text';

const page = (id: string, title: string, edited_at = '2026-12-01T00:00:00.000Z') => ({ id, title, edited_at }) as Page;

describe('blocks of a doc', () => {
  it('reads each kind of block', () => {
    const html =
      '<h1>Goa &amp; back</h1><p>One<br>two</p><ul><li><p>a</p><ul><li><p>b</p></li></ul></li></ul>' +
      '<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox"><span></span></label><div><p>done</p></div></li></ul>' +
      '<blockquote><p>q</p></blockquote><pre><code>x &lt; y</code></pre><hr>' +
      '<div class="tableWrapper"><table><tbody><tr><th><p>Day</p></th><th><p>Plan</p></th></tr></tbody></table></div><p></p>';
    expect(htmlBlocks(html)).toEqual([
      { kind: 'heading', text: 'Goa & back' },
      { kind: 'text', text: 'One two' },
      { kind: 'item', text: 'a' },
      { kind: 'item', text: 'b' },
      { kind: 'check', text: 'done', done: true },
      { kind: 'quote', text: 'q' },
      { kind: 'code', text: 'x < y' },
      { kind: 'row', text: 'Day Plan' },
    ]);
  });

  it('is not confused by ">" inside an attribute', () => {
    expect(htmlBlocks('<p>a<img title="x > y" src="s">b</p>')).toEqual([{ kind: 'text', text: 'ab' }]);
  });
});

describe('search', () => {
  const blocks: Record<string, Block[]> = {
    a: [{ kind: 'text', text: 'Arrive, swim, dinner in Palolem' }, { kind: 'text', text: 'Other line' }],
    b: [{ kind: 'text', text: `${'word '.repeat(40)}palolem ${'word '.repeat(40)}` }],
  };
  const find = (query: string, pages: Page[]) => searchPages(pages, (id) => blocks[id] ?? [], query);

  it('puts titles first, then the latest edits', () => {
    const pages = [page('a', 'Trip', '2026-12-02T00:00:00.000Z'), page('b', 'Costs', '2026-12-03T00:00:00.000Z'), page('c', 'Palolem beach')];
    expect(find('PALOLEM', pages).map((hit) => hit.page.id)).toEqual(['c', 'b', 'a']);
  });

  it('needs every word, across title and text', () => {
    expect(find('trip swim', [page('a', 'Trip')])[0].line).toBe('Arrive, swim, dinner in Palolem');
    expect(find('trip kayak', [page('a', 'Trip')])).toEqual([]);
    expect(find('   ', [page('a', 'Trip')])).toEqual([]);
  });

  it('cuts a long line down to the match', () => {
    const line = find('palolem', [page('b', 'Costs')])[0].line!;
    expect(line).toContain('palolem');
    expect(line.length).toBeLessThan(100);
  });

  it('marks the words, whatever characters they hold', () => {
    expect(highlight('Pay (now)', ['(now)'])).toEqual([{ text: 'Pay ', match: false }, { text: '(now)', match: true }]);
  });
});

describe('dates', () => {
  const now = new Date(2026, 11, 27, 12, 0);
  const when = (...args: [number, number, number, number, number]) => formatWhen(new Date(...args).toISOString(), now);
  it('says how long ago', () => {
    expect(when(2026, 11, 27, 11, 59)).toBe('1 min ago');
    expect(when(2026, 11, 27, 10, 59)).toBe('1 hour ago');
    expect(when(2026, 11, 26, 23, 0)).toBe('Yesterday');
    expect(when(2026, 11, 22, 9, 0)).toBe('Tuesday');
    expect(when(2026, 11, 18, 9, 0)).toBe('18 Dec');
    expect(when(2025, 11, 18, 9, 0)).toBe('18 Dec 2025');
    expect(formatWhen('nonsense', now)).toBe('');
  });
});
