import { describe, expect, it } from 'vitest';
import { fileName, replaceImage, splitTitle } from './names';

describe('file names', () => {
  it('drops characters other systems refuse', () => {
    expect(fileName('Goa: trip / plan?')).toBe('Goa trip plan');
    expect(fileName('..hidden.')).toBe('hidden');
    expect(fileName('  \n ')).toBe('Untitled');
    expect(fileName('गोवा यात्रा')).toBe('गोवा यात्रा');
    expect(fileName('x'.repeat(300))).toHaveLength(100);
  });
});

describe('titles of imported files', () => {
  it('uses a heading at the top, and takes it out of the text', () => {
    expect(splitTitle('\uFEFF# Goa **trip** \\#1\r\n\r\nText', 'a.md')).toEqual({ title: 'Goa trip #1', rest: '\nText' });
  });

  it('drops emphasis, but not a lone star or an underscore in a word', () => {
    expect(splitTitle('# Dal *makhani* and _rice_', 'a.md').title).toBe('Dal makhani and rice');
    expect(splitTitle('# 2 * 3 * 4 and snake_case_name', 'a.md').title).toBe('2 * 3 * 4 and snake_case_name');
  });

  it('uses the file name when the text starts with something else', () => {
    expect(splitTitle('Text\n\n# Later', 'My notes.v2.md')).toEqual({ title: 'My notes.v2', rest: 'Text\n\n# Later' });
    expect(splitTitle('## Smaller heading', 'a.md').title).toBe('a');
    expect(splitTitle('', 'empty.md')).toEqual({ title: 'empty', rest: '' });
  });
});

it('points images to the exported files', () => {
  const markdown = '![](/api/uploads/p/a.enc) ![](http://localhost:8001/api/uploads/p/a.enc) ![](/api/uploads/p/b.enc)';
  expect(replaceImage(markdown, '/api/uploads/p/a.enc', 'images/1.png')).toBe(
    '![](images/1.png) ![](images/1.png) ![](/api/uploads/p/b.enc)',
  );
});
