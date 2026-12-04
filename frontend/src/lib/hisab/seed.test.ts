import { describe, expect, it } from 'vitest';
import { seedCategoryId } from './ids';
import { seedCategories, seedList, seedRank, slug } from './seed';

describe('default categories', () => {
  it('has the agreed groups', () => {
    const list = seedList();
    expect(list.filter((c) => c.flow === 'expense' && !c.parentKey)).toHaveLength(13);
    expect(list.filter((c) => c.flow === 'expense' && c.parentKey)).toHaveLength(42);
    expect(list.filter((c) => c.flow === 'income')).toHaveLength(7);
    expect(new Set(list.map((c) => c.key)).size).toBe(list.length);
  });

  it('makes stable slugs', () => {
    expect(slug('Café & snacks')).toBe('cafe-and-snacks');
    expect(slug('Bills & utilities')).toBe('bills-and-utilities');
    expect(slug('EMI & loans')).toBe('emi-and-loans');
  });

  it('gives the same ids on every device and links children to parents', () => {
    const first = seedCategories('user-1', 'now');
    const again = seedCategories('user-1', 'later');
    expect(again.map((c) => c.id)).toEqual(first.map((c) => c.id));
    const groceries = first.find((c) => c.name === 'Groceries')!;
    expect(groceries.id).toBe(seedCategoryId('user-1', 'food/groceries'));
    expect(groceries.parent_id).toBe(seedCategoryId('user-1', 'food'));
    expect(seedCategories('user-2', 'now')[0].id).not.toBe(first[0].id);
  });

  it('ranks the default chips first', () => {
    const rank = seedRank('user-1');
    expect(rank.get(seedCategoryId('user-1', 'food/groceries'))).toBe(0);
    expect(rank.get(seedCategoryId('user-1', 'other'))).toBe(5);
    expect(rank.get(seedCategoryId('user-1', 'food'))).toBe(6);
  });
});
