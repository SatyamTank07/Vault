# Hisab: personal finance inside Vault

**Date:** 2026-12-04
**Status:** Design approved stage by stage (requirements, data model, high-level design, UI). This document is the written spec for review before the implementation plan.
**UI mockup:** `C:\Satyam\Vault_Project\hisab-ui-mockup.html` (outside the repo, approved)

---

## 1. Goal

Hisab is a second app inside Vault for tracking personal money: everyday spending and income across several accounts, credit cards, recurring payments, monthly budgets and investments. It follows Vault's two core rules:

- **End-to-end encrypted.** The server stores only ciphertext. Every total, chart and calculation runs in the browser.
- **Local-first / offline.** It reads from a copy on the device and writes go through the existing outbox, the same as notes. It works fully offline and syncs when the server is reachable.

Every user has their own Hisab. Single currency (INR). Months are calendar months.

## 2. Scope

### In scope
| Area | What |
|---|---|
| Accounts | cash, bank, wallet/UPI, credit card (several), investment platform. Opening balance on any date (past dates allowed). Archive instead of delete. |
| Entries | expense, income, transfer between accounts. Two-level categories, free tags, optional note. |
| Credit cards | statement day + due day per card; "statement due" vs "unbilled"; a computed "pay bill" Due item. |
| Recurring rules | rent, subscriptions, EMIs, salary, SIPs. Per-rule `auto_post` switch, **default off** (= confirm from the Due list). Confirm / edit / skip each occurrence. |
| Budgets | monthly limit per category (a parent's limit covers its children) + optional overall monthly limit. Resets each month, no rollover. |
| Investments | Stock, MF, Commodity (units × price you enter by hand) and FD (cumulative only; value from rate + compounding). Each holding belongs to a platform account. Totals by platform **and** by asset type. Opening position + optional older trades. FIFO realised gains. Charges, tax and TDS entered by hand per trade. XIRR. |
| Reports | monthly totals, spending by category, income vs spending trend, budget progress, net worth (now + 12-month trend), invested vs current value. |

### Out of scope (for now)
Bonds, insurance, PPF/EPF/NPS, FD interest payouts, udhaar (who owes whom), multiple currencies, links to notes, payee field, split entries, receipt photos, bank/CSV import, CSV export, tax (STCG/LTCG) reports, push notifications, custom month start day, budget rollover, live prices.

New asset types (bonds, insurance) can be added later as new client-side kinds/fields, with **no backend change** (see §4).

## 3. Placement and navigation

- The header brand becomes an **app switcher**: `Vault ▾ Notes | Hisab`. The last app used is remembered per device (`localStorage` key `vault-app`).
- **Notes stays exactly as it is today**, including the blue accent.
- In Hisab the header shows the tabs **Overview · Entries · Accounts · Invest · Budgets**, a **"N due"** pill (only when N > 0), a primary **"+ Add"** button, and the existing avatar menu.
- **Hisab's accent is orange:** light `#ea580c` (hover `#c2410c`, soft `#fff7ed`, line `#fed7aa`), dark `#fb923c` (hover `#fdba74`, soft `rgba(251,146,60,.13)`, line `rgba(251,146,60,.38)`). It's applied by setting `data-app="hisab"` on `<html>` and overriding the accent tokens in `index.css` for light, OS-dark and forced-dark, mirroring the existing `data-theme` selectors. Putting it on `<html>` means portalled menus and modals pick it up too.
- On phones the tabs are icon-only (same pattern as Notes), "+ Add" becomes the existing floating action button, and Quick add opens as a bottom sheet.

## 4. Data model

### 4.1 Server table: one generic encrypted-record table

```
hisab_records
  id          VARCHAR  PK      client-generated UUID
  user_id     VARCHAR  FK → users.id ON DELETE CASCADE, indexed
  kind        VARCHAR          'account'|'category'|'entry'|'holding'|'trade'|'price'|'rule'|'budget'
  data        TEXT             'v1:<base64 iv+ciphertext>' of the JSON record; '' when deleted
  version     INTEGER          1 on create, +1 on every put/delete
  writer      VARCHAR          sync client_id of the last writer
  deleted     BOOLEAN          tombstone
  seq         BIGINT           from Postgres sequence hisab_record_seq, set on every write
  updated_at  TIMESTAMPTZ
  INDEX (user_id, seq)
```

- Created by `Base.metadata.create_all` (new table, so no `run_schema_migrations` entry is needed). The `seq` column uses a SQLAlchemy `Sequence("hisab_record_seq")` so `create_all` creates the sequence.
- No ORM relationship on `User`. Account deletion relies on the DB-level `ON DELETE CASCADE`. `crud.delete_user` must be checked to confirm the rows are removed (passive deletes).
- The server sees only: how many records of each kind a user has, and when they changed.

### 4.2 Record conventions (inside the encrypted `data`)

- **Money:** integer **paise** (`₹450.50` → `45050`). Never floats.
- **Units / prices:** JS numbers. Calculated unit totals are rounded to 6 decimals to remove float noise. Display: MF 3 decimals, shares up to 4, grams 4, prices 2–4.
- **Dates:** `"YYYY-MM-DD"` strings (local calendar date, no time zone).
- **Links:** other records' ids stored as plain fields inside the encrypted JSON.
- Every record has `created_at` and `updated_at` (ISO timestamps set by the client).

### 4.3 Kinds

**`account`**
| Field | Type | Notes |
|---|---|---|
| name | string | |
| type | `cash`·`bank`·`wallet`·`credit_card`·`investment` | |
| opening_balance | paise (signed) | negative = owed (credit cards). The UI asks for "amount owed" on cards and stores it negated. |
| opening_date | date | any date; the balance at the **start** of that day |
| statement_day | 1–31 \| null | credit cards only |
| due_day | 1–31 \| null | credit cards only |
| icon | string \| null | optional emoji |
| archived | boolean | |

**`category`**
| Field | Type | Notes |
|---|---|---|
| name | string | |
| flow | `expense`·`income` | |
| parent_id | id \| null | null = top level; max two levels (a child cannot have children) |
| icon | string \| null | emoji |
| archived | boolean | |

**`entry`**
| Field | Type | Notes |
|---|---|---|
| type | `expense`·`income`·`transfer` | |
| date | date | |
| amount | paise > 0 | |
| account_id | id | expense/transfer: from; income: into |
| to_account_id | id \| null | transfer only, ≠ account_id |
| category_id | id \| null | required for expense/income (flow must match), null for transfer |
| note | string | may be empty |
| tags | string[] | lower-case, no `#`, trimmed, de-duplicated |
| holding_id | id \| null | optional, income only: dividend credited by a holding (counts in its returns) |
| rule_id, rule_date | id, date \| null | set when the entry was posted from a recurring rule |

**`holding`**
| Field | Type | Notes |
|---|---|---|
| account_id | id | platform account (type `investment`, or `bank` for bank FDs) |
| asset_type | `stock`·`mf`·`commodity`·`fd` | |
| name | string | |
| unit_label | `units`·`shares`·`g` \| null | null for FD |
| rate | number \| null | FD: annual % |
| compounding | `monthly`·`quarterly`·`yearly`·`simple` \| null | FD only |
| start_date, maturity_date | date \| null | FD only; maturity > start |
| archived | boolean | |

A holding stores no amounts. Units, cost and value are calculated from trades and prices.

**`trade`**
| Field | Type | Notes |
|---|---|---|
| holding_id | id | |
| side | `buy`·`sell` | |
| date | date | |
| amount | paise > 0 | money paid (buy) or received (sell), **before** charges and tax |
| units | number > 0 \| null | null for FD |
| charges | paise ≥ 0 | brokerage, STT, stamp duty… |
| tax | paise ≥ 0 | e.g. TDS when an FD closes |
| funding_account_id | id \| null | cash account debited (buy) or credited (sell). **null = opening position** (affects no account) |
| rule_id, rule_date | id, date \| null | SIP instalments |

- An FD is opened by one `buy` (principal) and closed by one `sell` (amount received, with `tax` = TDS).
- An existing holding is entered as one `buy` dated in the past with `funding_account_id = null`. Older trades can be added any time.
- A sell cannot exceed the units held on its date (checked in the form).

**`price`**
| Field | Type |
|---|---|
| holding_id | id |
| date | date |
| price | number > 0 (per unit) |

Every trade with units is also an implied price point (`amount / units`). The latest price on or before a date is the one with the greatest date; ties are broken by the later `updated_at`.

**`rule`** (recurring)
| Field | Type | Notes |
|---|---|---|
| name | string | |
| makes | `entry`·`trade` | `trade` = SIP |
| template | object | `entry`: `{type, amount, account_id, to_account_id, category_id, note, tags}`; `trade`: `{holding_id, amount, funding_account_id, charges}` (always a buy) |
| frequency | `weekly`·`monthly`·`yearly` | |
| interval | int ≥ 1 | |
| start_date | date | |
| end_date | date \| null | |
| auto_post | boolean | default **false** |
| skipped | date[] | occurrences you skipped |
| paused | boolean | paused rules produce no Due items and don't auto-post |

**`budget`**
| Field | Type | Notes |
|---|---|---|
| category_id | id \| null | null = overall monthly limit; otherwise an expense category (parent or child) |
| monthly_limit | paise \| null | null = no budget from this month on |
| from_month | `"YYYY-MM"` | |

The limit that applies to month M is the record with the greatest `from_month ≤ M` for that category. Changing a limit adds a new record, so past months keep their old limits.

### 4.4 Deterministic ids

Some records must be created only once even if two offline devices both create them. Their id is derived instead of random:

```
detId(userId, namespace, key) = UUID formatted from SHA-256(`${userId}:${namespace}:${key}`)[0..16],
                                with version nibble = 5 and RFC 4122 variant bits
```

- Default categories: `detId(user, 'category', '<seed key>')`, e.g. `food`, `food/groceries`.
- Recurring occurrences: `detId(user, 'occurrence', '<rule_id>:<YYYY-MM-DD>')`, used as the id of the posted entry or trade.

The user id is part of the input, so ids never collide across users.

## 5. Server API

### 5.1 New sync ops on the existing `POST /api/sync/push`

They go through `crud._apply_sync_op` and get the existing `applied_sync_ops` duplicate-push protection.

**`hisab_put`** `{id, kind, data, base_version, deterministic?}`
1. Validate: `id` is a UUID, `kind` is one of the 8 kinds, `data` starts with `v1:` and is ≤ 64 KB.
2. Take `pg_advisory_xact_lock(hashtext(user_id))` so that, **per user**, `seq` order equals commit order. Otherwise a slower transaction with a smaller `seq` could commit after a client has already pulled past it, and that change would be missed for good.
3. Load the row by id.
   - **No row:** insert with `version = 1`, `writer = client_id`, `deleted = false`, `seq = nextval`. → `applied`.
   - **Row owned by another user:** → `error "id in use"`.
   - **Row exists, and `row.version == base_version` or `row.writer == client_id`:** update `data`, `kind`, `deleted = false`, `version += 1`, `writer`, `seq = nextval`, `updated_at`. → `applied`.
   - **Otherwise** (stale base, or `base_version` null on an existing row written by another device): → `conflict` with `record = {id, kind, data, version, deleted, seq}`. Nothing is written.

**`hisab_delete`** `{id, base_version}`
- No row → `applied` (already gone).
- Same ownership and conflict check as put. On success: `deleted = true`, `data = ''`, `version += 1`, `writer`, `seq = nextval`. → `applied`.

`SyncOpResult` gains an optional `record` field for Hisab conflicts. The existing `note` field is unchanged.

### 5.2 New `GET /api/hisab/changes?since=<seq>&limit=<n>`

- Auth as usual. `since` defaults to 0, `limit` defaults to 1000 (max 1000).
- Returns `{ records: [{id, kind, data, version, deleted, seq}], next_since, more }`: the user's rows with `seq > since`, ordered by `seq`. `next_since` is the last `seq` returned (or `since` if none), and `more` is true when the page was full.
- Read-only. Tombstones are included and kept forever (they are tiny).

## 6. Client architecture

```
components/Hisab/        UI: HisabApp (tabs), Overview, Entries, Accounts, Invest, Budgets,
                         QuickAdd, EntryForm, AccountForm, HoldingForm, TradeForm, PriceForm,
                         RuleForm, RulesList, CategoriesManager, ConflictsBanner, charts
        │ reads plain records         ▲ put()/remove()
lib/hisab/               no UI code, no React except store's hook
  types.ts               record types per kind + validation
  store.ts               decrypt/encrypt, in-memory view, useHisab(), put(), remove()
  money.ts               paise ↔ text, Indian grouping, compact L/Cr, amount parsing
  dates.ts               month ranges, clamped day-of-month, financial year
  ids.ts                 detId()
  ledger.ts              balances, monthly totals, category sums, budgets, card statements
  invest.ts              units, FIFO cost/realised gain, value, FD value, XIRR, totals by type/platform
  recurring.ts           occurrence dates, Due list, auto-post candidates
  seed.ts                default categories
        │ ▲
lib/replica.ts (existing)   shared outbox + sync lock; sync() = push → pull notes snapshot → pull Hisab changes
lib/localDb.ts (existing)   IndexedDB version 3 → 4: stores hisabRecords, hisabConflicts; meta key hisabCursor
```

### 6.1 Encryption
- Reuse the unlocked note key (`getActiveVaultKey()`) and the `v1:` AES-GCM format. No new secret; the recovery phrase covers Hisab.
- `crypto.ts` gets small exported helpers `encryptText(text, key)` / `decryptText(cipher, key)`. `encryptNote`/`decryptNote` are refactored to use them, with no change in behaviour.
- `data` = `encryptText(JSON.stringify(record))`. Plain records live **only in memory**, never in IndexedDB or localStorage.

### 6.2 Store (`lib/hisab/store.ts`)
- **Lazy:** opened the first time the user switches to Hisab in a session (`openHisab(userId)`). It loads `hisabRecords` and decrypts everything into `Map<kind, Map<id, record>>`.
- **View** = server copy (`hisabRecords`) overlaid with confirmed-but-not-yet-pulled ops, then pending outbox `hisab_put`/`hisab_delete` ops in order. This is the same layering `replica.ts` uses for notes.
- `put(kind, record, {deterministic?})`: validate → encrypt → `enqueue('hisab_put', {id, kind, data, base_version, deterministic})`. `base_version` is the version in `hisabRecords` for that id, or null.
- `remove(id)`: `enqueue('hisab_delete', {id, base_version})`.
- `useHisab()` re-renders on change, including changes from other tabs via the existing BroadcastChannel.
- A record that fails to decrypt or validate is skipped and counted. If the count is > 0, a small banner says "N Hisab records couldn't be read".

### 6.3 Sync changes (`lib/replica.ts`, `lib/ops.ts`)
- `ops.ts`: add the `hisab_put`/`hisab_delete` op types. The notes `applyOp` ignores them. Coalescing: a `hisab_put` followed by another `hisab_put` of the same id merges into the later one, keeping the earlier `base_version`.
- After the notes snapshot pull, `sync()` calls `pullHisabChanges()`. It pages `GET /api/hisab/changes?since=cursor` until `more` is false, writes rows to `hisabRecords`, advances `meta.hisabCursor`, and notifies the store, which decrypts only the changed rows. A device with no cursor starts at 0.
- **Conflict result:** if the op had `deterministic: true`, accept the server copy silently and drop the op. Otherwise save `{op, server record, at}` in `hisabConflicts` and drop the op. The **ConflictsBanner** in Hisab ("1 change conflicted with another device") lets you **Use mine** (re-enqueue the put with `base_version = server.version`) or **Keep theirs** (discard).
- `error` results are logged and dropped, the same as notes ops.
- Logout's existing `deleteDB` removes the Hisab stores too, so nothing extra is needed.

## 7. Calculations (all in `lib/hisab/`, all unit-tested)

### 7.1 Account balance at date D (end of day)
```
opening_balance                                   (if opening_date ≤ D)
+ Σ income  into A        (date in [opening_date, D])
− Σ expense from A
− Σ transfers from A      + Σ transfers to A
− Σ buy trades funded by A  (amount + charges + tax)
+ Σ sell trades funded by A (amount − charges − tax)
```
Entries dated before the account's `opening_date` are ignored for its balance (they are already included in the opening balance). The entry form warns when you pick such a date.

### 7.2 Credit card statement (for card account C, today T)
- `close` = the latest date ≤ T whose day = `statement_day`, clamped to the month's last day.
- `owed_close = max(0, −balance(C, close))`
- `paid_since` = Σ inflows to C (transfers in, income into C) dated after `close`
- `statement_due = max(0, owed_close − paid_since)`
- `due_date` = the first date after `close` whose day = `due_day` (clamped)
- `owed_now = max(0, −balance(C, T))`; `unbilled = max(0, owed_now − statement_due)`
- If `statement_due > 0`, a Due item appears: "Pay <card> ₹X by <due_date>". It has no Skip, and it disappears once payments cover it. **Pay** opens Quick add as a transfer into C with the amount filled in.

### 7.3 Monthly totals and categories (month M)
- Spending = Σ `expense` entries in M. Income = Σ `income` entries in M. Saved = income − spending. Transfers and trades are excluded from both.
- Spending by category rolls children up into their parent for the Overview list. The full breakdown shows both levels.

### 7.4 Budgets (month M)
- Spent for category X = Σ expenses in M whose category is X or a child of X.
- Overall spent = all expenses in M.
- Bar colour: green < 80 %, amber 80–100 %, red > 100 %.
- "Left per day" = (limit − spent) / days remaining including today, current month only.

### 7.5 Investments (holding H, date D)
- **Units held** = Σ buy units − Σ sell units for trades ≤ D.
- **FIFO:** each buy is a lot with cost = amount + charges + tax. Sells consume the oldest lots first. Realised gain of a sell = (amount − charges − tax) − cost of the consumed units (pro-rata within a lot).
- **Invested** (shown) = remaining cost of the open lots.
- **Price at D** = the latest `price` record or implied trade price ≤ D. **Value** = units × price, rounded to paise. If H has no price at all, value = invested.
- **Stale price** warning when the latest price is more than 30 days old.
- **FD value at D:**
  - P = buy amount; t = days(start → min(D, maturity)) / 365; r = rate/100
  - compound: P × (1 + r/n)^(n·t), with n = 12 / 4 / 1; simple: P × (1 + r·t)
  - Maturity amount = the same formula at maturity_date.
  - After a `sell` (closed): value 0, and realised gain = (sell amount − tax) − (P + buy charges).
- **Dividends:** income entries with `holding_id` add to that holding's total return and XIRR.
- **XIRR:**
  - Cash flows: buys negative (amount + charges + tax), sells positive (amount − charges − tax), dividends positive, plus the current value as a positive flow today.
  - Solved with Newton–Raphson (start 0.1), falling back to bisection on [−0.9999, 10]. Returns null when there are fewer than two flows, no sign change, or no convergence (shown as "—").
  - Portfolio XIRR uses the same method over all holdings' flows.
- **Totals** are grouped by asset type and by platform account.
- **"Charges & tax paid"** = Σ trade charges + tax in the current financial year (1 Apr – 31 Mar).

### 7.6 Net worth at D
Σ balance of all accounts (credit cards contribute negative, platform accounts contribute their cash) + Σ value of all holdings at D. The trend uses the value at each month-end for the last 12 months, with today as the final point.

### 7.7 Recurring rules
- **Occurrence dates** from `start_date` to `min(end_date, horizon)`:
  - monthly/yearly keep the start's day-of-month, clamped to the month's last day (31st → 30th/28th; 29 Feb → 28 Feb in non-leap years);
  - weekly steps 7 × interval days.
- **Occurrence state:**
  - **posted** if a record with `detId(rule, date)` exists and isn't deleted;
  - **skipped** if the date is in `skipped`, **or** the posted record was deleted (deleting a posted occurrence counts as skipping it, so auto-post never re-creates it);
  - otherwise **pending**.
- **Due list:** pending occurrences dated ≤ today + 3 days, for non-paused rules, plus card bill items (§7.2), sorted by date. The header pill shows the count.
- **Auto-post:** after each Hisab pull, and when Hisab opens, every pending occurrence ≤ today of an `auto_post` rule is posted with its deterministic id and `deterministic: true`. A SIP auto-posts only if the holding has a price ≤ that date; otherwise it stays in Due.
- **Confirm (Post):**
  - creates the entry/trade from the template with `date = rule_date`, using the deterministic id;
  - **Edit** opens the form prefilled, and saving posts it with the same id;
  - **Skip** appends the date to `rule.skipped`;
  - SIP confirm has an optional **NAV** field: units = amount / NAV (3 decimals), or the last price if left blank.
- Editing a rule never changes occurrences that are already posted.

## 8. Screens (as in the approved mockup)

1. **Switcher:** brand menu with Notes / Hisab; the brand mark turns orange with "₹" in Hisab.
2. **Overview** (month arrows):
   - tiles: Net worth (change since the 1st), Spent this month (vs the overall limit if one is set, otherwise vs last month), Income (with saved %), Investments (value, gain, XIRR);
   - **Due** card with Post / Edit / Skip (Pay for cards) and a **Recurring** link that opens RulesList;
   - Income vs spending bars (last 6 months), Where it went (top 5 parents + "N more"), Net worth line (12 months).
3. **Quick add** (modal on desktop, bottom sheet on phone):
   - Expense / Income / Transfer;
   - large amount with autofocus and the numeric keyboard;
   - 6 category chips: most-used for that type in the last 90 days, with seed order as fallback, plus "More…" (full two-level list with search and a "Manage categories" link);
   - account (starts on the last used, `localStorage` key `hisab-last-account`), date (Today), note, collapsed tags;
   - Enter = Save, Shift+Enter = Save and add another;
   - Transfer shows From → To, plus a "fill amount" hint when the target is a card with `statement_due > 0`.
4. **Entries:**
   - month arrows, filter chips (type, account, category, tag), search across all months (note, tags, category name, amount);
   - a totals bar that follows the filters;
   - a list grouped by day with day totals; a "↻" tag on rule-posted entries;
   - tapping a row opens the edit form with Delete. A **Categories** button opens CategoriesManager.
5. **Accounts:**
   - groups: Bank · Cash · Wallets, Credit cards, Investment platforms, with group totals;
   - card tiles show statement vs unbilled and a Pay button;
   - tapping an account opens Entries filtered to it, plus Edit;
   - "+ Account"; an "Archived accounts (N)" link.
6. **Invest:**
   - tiles: Invested, Current value, Gain (+ %, XIRR), Charges & tax this FY;
   - By type / By platform toggle; a table with group rows and ⚠ on stale prices;
   - clicking a holding opens a detail panel: Buy, Sell, Update NAV/price, Edit; avg buy price, XIRR, realised gain, trade list, "Add older trade";
   - "+ Holding" (MF/stock/commodity: name, platform, unit label, opening units + avg price + date + optional funding account; FD: name, bank, principal, rate, compounding, start, maturity, funding account).
7. **Budgets:**
   - month arrows; the overall limit bar with "₹X left · about ₹Y a day";
   - category rows (parents with their budgeted children indented);
   - click a limit to edit it (applies from this month); "+ Budget"; a line for "Not budgeted this month".
8. **Forms:** SIP confirm (amount, optional NAV with a units preview, from-account, charges, Post / Skip); RuleForm (name, makes, template fields, repeats, start, optional end, "Ask me first" / "Post automatically", default Ask).
9. **Phone:** icon tabs, FAB, bottom-sheet Quick add, compact amounts (₹18.4L / ₹1.2Cr) on small tiles only.

**Additions not drawn in the mockup:** CategoriesManager (add, rename, set icon, move under a parent, archive), RulesList (name, next date, amount, auto badge, pause, edit), ConflictsBanner, the unreadable-records banner, and the archived accounts list. All use the same visual style.

### 8.1 Formatting and input
- Amounts use `Intl.NumberFormat('en-IN')`: `₹1,24,500.50`, with paise hidden when zero. Expenses show `−₹450`, income `+₹…` in green, transfers neutral.
- Amount input accepts digits, one `.`, at most 2 decimals and pasted commas. It must be > 0 and ≤ ₹99,99,99,999.99.

### 8.2 Validation (client, before put)
- Transfer from ≠ to.
- The category flow must match the entry type.
- The account must not be archived, for new entries.
- A sell can't exceed the units held.
- FD maturity must be after start.
- `statement_day`/`due_day` are required for credit cards.
- Category depth is at most 2.
- Accounts, categories and holdings that have records pointing at them can only be **archived**. Delete is offered only when nothing points at them.

## 9. Default categories (`seed.ts`)

These are created the first time Hisab opens with no categories, using deterministic ids.

**Expense:**
- 🍔 Food: Groceries, Dining out, Food delivery, Café & snacks
- 🏠 Housing: Rent, Maintenance, Repairs
- 💡 Bills & utilities: Electricity, Water, Gas, Mobile recharge, Internet, DTH
- 🚕 Transport: Fuel, Cab & auto, Public transport, Vehicle service, Parking & tolls
- 🛒 Shopping: Clothes, Electronics, Household, Personal care
- 💊 Health: Doctor, Medicines, Fitness
- 🎬 Entertainment: Movies, Subscriptions, Outings
- ✈️ Travel: Tickets, Hotels, Trip expenses
- 📚 Education: Courses, Books
- 🏦 EMI & loans: Home loan EMI, Vehicle loan EMI, Personal loan EMI
- 🎁 Family & gifts: Gifts, Family support, Donations
- 🧾 Fees & taxes: Bank charges, Card fees & interest, Income tax
- 📦 Other

**Income:** 💼 Salary, 🧑‍💻 Freelance, 🏦 Interest, 📈 Dividend, ↩️ Refund & cashback, 🎁 Gift received, ➕ Other income

## 10. Error handling summary

| Situation | Behaviour |
|---|---|
| Offline | Everything works from the device; the outbox grows; the existing "Offline · N to sync" pill counts Hisab ops too. |
| Conflict (non-deterministic) | Losing edit is kept in `hisabConflicts`; the banner offers Use mine / Keep theirs. |
| Conflict (deterministic id) | Server copy accepted silently. |
| Server rejects an op (`error`) | Logged and dropped, like notes ops. |
| Record can't be decrypted/validated | Skipped; banner shows the count. |
| Vault locked during conflict handling | The op stays queued (same as notes). |
| SIP auto-post without any price | Stays in Due for manual confirm. |

## 11. Testing

- **Add Vitest** as a dev dependency with `"test": "vitest run"`. Tests live next to the code as `src/lib/hisab/*.test.ts` and run in the Node environment (WebCrypto is available in Node for `detId`).
- Unit tests cover:
  - `money`: parse and format, Indian grouping, L/Cr compacting;
  - `dates`: clamping, FY bounds;
  - `ids`: stable and UUID-shaped;
  - `ledger`: balances incl. opening-date cut-off, card statement/unbilled/paid cases, budgets with parent roll-up and `from_month` history;
  - `invest`: FIFO across partial sells, charges and tax, implied prices, FD compound/simple/maturity/closed, XIRR against known values and no-solution cases;
  - `recurring`: month-end clamping, weekly/yearly, skipped, deleted-means-skipped, Due window, SIP auto-post without a price.
- Backend: no test suite exists. Verify by hand with curl/psql:
  - put → version and seq go up; stale base → conflict;
  - another device's null base → conflict; same client → applied; delete → tombstone;
  - `changes` paging; account deletion removes rows.
- UI: test by hand in the browser, online and offline. Offline behaviour needs a `npm run build` + `vite preview` run, as for notes.
- `npm run lint` and `npm run build` must pass.

## 12. Files touched

| File | Change |
|---|---|
| `backend/models.py` | + `HisabRecord`, `Sequence("hisab_record_seq")` |
| `backend/crud.py` | + `hisab_put` / `hisab_delete` in `_apply_sync_op`; + `get_hisab_changes`; confirm `delete_user` cascade |
| `backend/schemas.py` | + `HisabRecordOut`, `HisabChangesResponse`; `SyncOpResult.record` |
| `backend/main.py` | + `GET /api/hisab/changes` |
| `frontend/src/lib/crypto.ts` | + `encryptText` / `decryptText` (refactor, no behaviour change) |
| `frontend/src/lib/localDb.ts` | DB v4: `hisabRecords`, `hisabConflicts`; cursor in `meta` |
| `frontend/src/lib/ops.ts` | + 2 op types, coalescing rule |
| `frontend/src/lib/replica.ts` | Hisab pull after the snapshot; conflict routing for Hisab ops |
| `frontend/src/App.tsx`, `App.module.css` | app switcher, Hisab header controls, render `<HisabApp>` |
| `frontend/src/index.css` | `data-app="hisab"` accent tokens |
| `frontend/package.json` | + vitest, `test` script |
| new `frontend/src/lib/hisab/*` | as in §6 |
| new `frontend/src/components/Hisab/*` | as in §6 |
