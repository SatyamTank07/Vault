import { seedCategoryId } from './ids';
import type { Category, Flow } from './types';

/** Default categories (§9), created the first time Hisab opens with no categories. */

const EXPENSE: [icon: string, name: string, children: string[]][] = [
  ['🍔', 'Food', ['Groceries', 'Dining out', 'Food delivery', 'Café & snacks']],
  ['🏠', 'Housing', ['Rent', 'Maintenance', 'Repairs']],
  ['💡', 'Bills & utilities', ['Electricity', 'Water', 'Gas', 'Mobile recharge', 'Internet', 'DTH']],
  ['🚕', 'Transport', ['Fuel', 'Cab & auto', 'Public transport', 'Vehicle service', 'Parking & tolls']],
  ['🛒', 'Shopping', ['Clothes', 'Electronics', 'Household', 'Personal care']],
  ['💊', 'Health', ['Doctor', 'Medicines', 'Fitness']],
  ['🎬', 'Entertainment', ['Movies', 'Subscriptions', 'Outings']],
  ['✈️', 'Travel', ['Tickets', 'Hotels', 'Trip expenses']],
  ['📚', 'Education', ['Courses', 'Books']],
  ['🏦', 'EMI & loans', ['Home loan EMI', 'Vehicle loan EMI', 'Personal loan EMI']],
  ['🎁', 'Family & gifts', ['Gifts', 'Family support', 'Donations']],
  ['🧾', 'Fees & taxes', ['Bank charges', 'Card fees & interest', 'Income tax']],
  ['📦', 'Other', []],
];

const INCOME: [icon: string, name: string][] = [
  ['💼', 'Salary'],
  ['🧑‍💻', 'Freelance'],
  ['🏦', 'Interest'],
  ['📈', 'Dividend'],
  ['↩️', 'Refund & cashback'],
  ['🎁', 'Gift received'],
  ['➕', 'Other income'],
];

/** Shown as quick-add chips until real usage takes over. */
const DEFAULT_CHIPS = [
  'food/groceries',
  'food/dining-out',
  'transport/fuel',
  'shopping/household',
  'bills-and-utilities/mobile-recharge',
  'other',
];

/** "Café & snacks" → "cafe-and-snacks". Keys feed deterministic ids, so they must never change. */
export function slug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export interface SeedCategory {
  key: string;
  name: string;
  flow: Flow;
  icon: string | null;
  parentKey: string | null;
}

/** Every default category in display order: each parent followed by its children. */
export function seedList(): SeedCategory[] {
  const list: SeedCategory[] = [];
  for (const [icon, name, children] of EXPENSE) {
    const key = slug(name);
    list.push({ key, name, flow: 'expense', icon, parentKey: null });
    for (const child of children) {
      list.push({ key: `${key}/${slug(child)}`, name: child, flow: 'expense', icon: null, parentKey: key });
    }
  }
  for (const [icon, name] of INCOME) list.push({ key: slug(name), name, flow: 'income', icon, parentKey: null });
  return list;
}

export function seedCategories(userId: string, now: string): Category[] {
  return seedList().map((seed) => ({
    id: seedCategoryId(userId, seed.key),
    name: seed.name,
    flow: seed.flow,
    parent_id: seed.parentKey ? seedCategoryId(userId, seed.parentKey) : null,
    icon: seed.icon,
    archived: false,
    created_at: now,
    updated_at: now,
  }));
}

/** Sort rank for categories with no recent use: the default chips first, then seed order. */
export function seedRank(userId: string): Map<string, number> {
  const rank = new Map<string, number>();
  DEFAULT_CHIPS.forEach((key, i) => rank.set(seedCategoryId(userId, key), i));
  seedList().forEach((seed, i) => {
    const id = seedCategoryId(userId, seed.key);
    if (!rank.has(id)) rank.set(id, DEFAULT_CHIPS.length + i);
  });
  return rank;
}
