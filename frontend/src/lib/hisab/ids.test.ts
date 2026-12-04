import { describe, expect, it } from 'vitest';
import { detId, occurrenceId, sha256 } from './ids';

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const encode = (text: string) => new TextEncoder().encode(text);

describe('sha256', () => {
  it('matches the standard test vectors', () => {
    expect(hex(sha256(encode('')))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(hex(sha256(encode('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('matches WebCrypto around block boundaries', async () => {
    for (const length of [55, 56, 63, 64, 65, 119, 1000]) {
      const message = new Uint8Array(length).map((_, i) => (i * 31 + 7) & 0xff);
      const expected = new Uint8Array(await crypto.subtle.digest('SHA-256', message));
      expect(hex(sha256(message)), `length ${length}`).toBe(hex(expected));
    }
  });
});

describe('detId', () => {
  it('is stable and shaped like a version 5 UUID', () => {
    const id = detId('user-1', 'category', 'food/groceries');
    expect(id).toBe(detId('user-1', 'category', 'food/groceries'));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('differs by user, namespace and key', () => {
    const id = detId('user-1', 'category', 'food');
    expect(detId('user-2', 'category', 'food')).not.toBe(id);
    expect(detId('user-1', 'occurrence', 'food')).not.toBe(id);
    expect(detId('user-1', 'category', 'housing')).not.toBe(id);
    expect(occurrenceId('user-1', 'rule-1', '2026-01-05')).toBe(detId('user-1', 'occurrence', 'rule-1:2026-01-05'));
  });
});
