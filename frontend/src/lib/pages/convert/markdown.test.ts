import type { JSONContent } from '@tiptap/react';
import { describe, expect, it } from 'vitest';
import { jsonToMarkdown, markdownToJson } from './markdown';

const text = (value: string, ...marks: string[]): JSONContent => ({
  type: 'text', text: value, ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});
const p = (...content: (string | JSONContent)[]): JSONContent => ({
  type: 'paragraph', content: content.map((part) => (typeof part === 'string' ? text(part) : part)),
});
const node = (type: string, content: JSONContent[], attrs?: JSONContent['attrs']): JSONContent => ({
  type, ...(attrs ? { attrs } : {}), content,
});
const doc = (...content: JSONContent[]) => node('doc', content);
/** Neighbouring text with the same marks is one text to the editor. */
const joinText = (parts: JSONContent[]) =>
  parts.reduce<JSONContent[]>((joined, part) => {
    const last = joined.at(-1);
    if (part.type === 'text' && last?.type === 'text' && JSON.stringify(last.marks) === JSON.stringify(part.marks)) {
      joined[joined.length - 1] = { ...last, text: `${last.text}${part.text}` };
    } else joined.push(part);
    return joined;
  }, []);
/** Without the defaults the parser leaves out or adds, which mean the same. */
const tidy = (value: JSONContent): unknown =>
  JSON.parse(JSON.stringify(value), (key, inner) => {
    if (key === 'content') return joinText(inner);
    if (key === 'attrs' && inner && typeof inner === 'object') {
      const kept = Object.entries(inner).filter(([name, v]) => v !== null && v !== '' && !(name === 'start' && v === 1));
      return kept.length ? Object.fromEntries(kept) : undefined;
    }
    return inner;
  });
const survives = (...content: JSONContent[]) => {
  const markdown = jsonToMarkdown(doc(...content));
  expect(tidy(markdownToJson(markdown)), markdown).toEqual(tidy(doc(...content)));
};

describe('Markdown round trip', () => {
  it('keeps headings, marks, line breaks, quotes, code and rules', () => {
    survives(node('heading', [text('Goa trip')], { level: 1 }), node('heading', [text('Day 1')], { level: 3 }));
    survives(p(text('bold', 'bold'), ' and ', text('italic', 'italic'), ' and ', text('gone', 'strike'), ' ', text('x < y', 'code')));
    survives(p('one', { type: 'hardBreak' }, 'two'));
    survives(node('blockquote', [p('first'), p('second')]), { type: 'horizontalRule' });
    survives(node('codeBlock', [text('# a < b && c\n\n<details>\n* x | y')], { language: 'js' }));
  });

  it('keeps nested lists and checklists', () => {
    const item = (type: string, content: JSONContent[], attrs?: JSONContent['attrs']) => node(type, content, attrs);
    survives(node('bulletList', [item('listItem', [p('a'), node('orderedList', [item('listItem', [p('x')]), item('listItem', [p('y')])])]), item('listItem', [p('b')])]));
    survives(node('taskList', [
      item('taskItem', [p('done'), node('taskList', [item('taskItem', [p('nested')], { checked: false })])], { checked: true }),
      item('taskItem', [p('to do')], { checked: false }),
    ]));
  });

  it('keeps toggles, open or closed, with toggles inside', () => {
    survives(
      node('toggle', [
        p(text('If it rains', 'bold')), p('Museum'),
        node('toggle', [p('Inner'), node('bulletList', [node('listItem', [p('q')])])], { open: true }),
      ], { open: false }),
      p('after'),
    );
    survives(node('toggle', [p('Only a line')], { open: true }));
  });

  it('keeps tables whose cells hold bars and several lines', () => {
    const row = (type: string, ...cells: JSONContent[][]) => node('tableRow', cells.map((cell) => node(type, cell)));
    const table = (cell: JSONContent[]) =>
      node('table', [row('tableHeader', [p('Day')], [p('Plan | where')]), row('tableCell', [p('1')], cell), row('tableCell', [p('2')], [{ type: 'paragraph' }])]);
    const markdown = jsonToMarkdown(doc(table([p('Swim'), p('Eat')]), p('after')));
    expect(markdown).toBe('| Day | Plan \\| where |\n| --- | --- |\n| 1 | Swim<br>Eat |\n| 2 |  |\n\nafter\n');
    // Two paragraphs in a cell come back as two lines.
    const back = markdownToJson(markdown);
    expect(back.content?.map((block) => block.type)).toEqual(['table', 'paragraph']);
    expect(JSON.stringify(back)).toContain('Plan | where');
    expect(back.content![0].content![1].content![1].content).toEqual([p('Swim', { type: 'hardBreak' }, 'Eat')]);
  });

  it('keeps text that only looks like Markdown', () => {
    for (const line of [
      '# not a heading', '- not a list', '+ nor this', '1. not numbered', '2) nor this', '> not a quote', '---', '===',
      '*stars* and _lines_ and `ticks` and ~waves~ and ~~more~~', '++plus++', '[label](page)', '![x](y)',
      'C:\\new\\*', '<b>tags</b> & &amp; <details>', '- [ ] not a task', '| a | b |', '**', 'नमस्ते *दुनिया* ₹1,200',
    ]) survives(p(line));
    survives(p('- one'), p('after'));
  });

  it('leaves ordinary text alone, so files stay readable', () => {
    const lines = ['2 * 3 = 6', 'snake_case_name', 'Total: ₹1,200 (approx.)', 'a - b', 'See #4 & more', '50% off!'];
    for (const line of lines) expect(jsonToMarkdown(doc(p(line)))).toBe(`${line.replace('&', '&amp;')}\n`);
  });
});

describe('Markdown from elsewhere', () => {
  it('turns remote images into links and keeps the vault\'s own', () => {
    const json = JSON.stringify(markdownToJson('![Cat](https://example.com/cat.png)\n\n![](/api/uploads/p1/a.enc)\n\n![bad](file:///etc/passwd)'));
    expect(json).toContain('"href":"https://example.com/cat.png"');
    expect(json).not.toContain('"src":"https');
    expect(json).toContain('"src":"/api/uploads/p1/a.enc"');
    expect(json).not.toContain('file:');
  });

  it('reads escaped characters', () => {
    expect(tidy(markdownToJson('5 \\* 3 \\# \\_x\\_'))).toEqual(tidy(doc(p('5 * 3 # _x_'))));
  });

  it('copes with Windows line endings and an empty file', () => {
    expect(markdownToJson('# A\r\n\r\ntext').content?.map((block) => block.type)).toEqual(['heading', 'paragraph']);
    expect(markdownToJson('').content).toHaveLength(1);
  });

  it('reads details blocks written by other apps', () => {
    const [toggle] = markdownToJson('<details><summary>More</summary>\nText\n</details>').content!;
    expect(toggle).toMatchObject({ type: 'toggle', attrs: { open: false } });
    expect(toggle.content).toHaveLength(2);
  });
});
