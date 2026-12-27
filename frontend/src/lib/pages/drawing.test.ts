import { describe, expect, it, vi } from 'vitest';
import { drawingBlocks, parseDrawing, signatureOf, viewOf, type DrawingElement } from './drawing';
import { LiveDrawing, type CanvasFile } from './liveDrawing';

const element = (id: string, more: Partial<DrawingElement> = {}): DrawingElement => ({
  id, type: 'rectangle', x: 0, y: 0, version: 1, versionNonce: id.charCodeAt(0), ...more,
});
const image = (id: string, fileId: string, more = {}) => element(id, { type: 'image', fileId, ...more });
const canvasFile = (id: string): CanvasFile => ({ id, dataURL: 'data:image/png;base64,AA==', mimeType: 'image/png' });
const VIEW = viewOf({});

describe('parseDrawing', () => {
  it('turns anything unreadable into an empty drawing', () => {
    for (const raw of [undefined, null, 'text', { elements: 'x', files: [] }]) {
      expect(parseDrawing(raw)).toEqual({ elements: [], appState: VIEW, files: {} });
    }
  });

  it('turns web pages into boxes that keep their link', () => {
    const { elements } = parseDrawing({
      elements: [element('a', { type: 'iframe', link: 'https://example.com' }), element('b', { type: 'embeddable' })],
    });
    expect(elements.map((one) => one.type)).toEqual(['rectangle', 'rectangle']);
    expect(elements[0].link).toBe('https://example.com');
  });
});

it('reads the labels for search, from top to bottom', () => {
  const blocks = drawingBlocks({
    elements: [
      element('a', { type: 'text', text: 'Pal-\nolem', originalText: 'Palolem', y: 50 }),
      element('b', { type: 'text', text: 'Margao station', y: 10 }),
      element('c', { type: 'text', text: 'gone', isDeleted: true }),
      element('d', { type: 'frame', name: 'Day 1', y: 5 }),
      element('e'),
    ],
  });
  expect(blocks.map((block) => block.text)).toEqual(['Day 1', 'Margao station', 'Palolem']);
});

it('tells a change from looking around', () => {
  const before = signatureOf([element('a')], VIEW);
  expect(signatureOf([element('a'), element('b', { isDeleted: true })], VIEW)).toBe(before);
  expect(signatureOf([element('a', { version: 2 })], VIEW)).not.toBe(before);
  expect(signatureOf([element('a')], { ...VIEW, viewBackgroundColor: '#000000' })).not.toBe(before);
});

describe('LiveDrawing', () => {
  it('does not count opening as a change', () => {
    const live = new LiveDrawing({ elements: [element('a')] }, vi.fn());
    expect(live.update([element('a')], VIEW, {})).toBe(false);
    expect(live.update([element('a')], VIEW, {})).toBe(false);
    expect(live.update([element('a', { version: 2 })], VIEW, {})).toBe(true);
  });

  it('is complete only once new images are stored', async () => {
    let finish: (path: string) => void = () => {};
    const live = new LiveDrawing(undefined, () => new Promise((resolve) => (finish = resolve)));
    live.update([], VIEW, {});
    live.update([image('i', 'f1')], VIEW, { f1: canvasFile('f1') });
    let ready = false;
    const waiting = live.ready().then(() => (ready = true));
    await Promise.resolve();
    expect(ready).toBe(false);
    finish('/api/uploads/p/1.enc');
    await waiting;
    expect(live.read().files).toEqual({ f1: { path: '/api/uploads/p/1.enc', mimeType: 'image/png' } });
  });

  it('tries an image again after a failure', async () => {
    const store = vi.fn().mockRejectedValueOnce(new Error('full')).mockResolvedValue('/api/uploads/p/1.enc');
    const live = new LiveDrawing(undefined, store);
    live.update([], VIEW, {});
    live.update([image('i', 'f1')], VIEW, { f1: canvasFile('f1') });
    await expect(live.ready()).rejects.toThrow('full');
    await live.ready();
    expect(Object.keys(live.read().files)).toEqual(['f1']);
  });

  it('stores an image once, and finds it again after Undo', async () => {
    const store = vi.fn().mockResolvedValue('/api/uploads/p/1.enc');
    const live = new LiveDrawing(undefined, store);
    const files = { f1: canvasFile('f1') };
    live.update([], VIEW, {});
    live.update([image('i', 'f1')], VIEW, files);
    await live.ready();
    live.update([image('i', 'f1', { isDeleted: true, version: 2 })], VIEW, files);
    await live.ready();
    expect(live.read().files).toEqual({});
    live.update([image('i', 'f1', { version: 3 })], VIEW, files);
    await live.ready();
    expect(Object.keys(live.read().files)).toEqual(['f1']);
    expect(store).toHaveBeenCalledTimes(1);
  });
});
