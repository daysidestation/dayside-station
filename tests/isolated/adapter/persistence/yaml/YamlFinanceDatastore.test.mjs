/**
 * YamlFinanceDatastore Tests
 */

import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { YamlFinanceDatastore } from "../../../../../__app_modules/money/finance/server/adapters/persistence/YamlFinanceDatastore.mjs";
import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import os from 'os';

describe('YamlFinanceDatastore', () => {
  let store;
  let testDataRoot;
  let mockConfigService;

  const mockBudgetConfig = {
    budget: [{ timeframe: { start: '2026-01-01', end: '2026-06-30' } }],
    mortgage: { accounts: ['Mortgage'], startDate: '2020-01-01' }
  };

  const mockTransactions = [
    { id: '1', date: '2026-01-15', amount: 50, description: 'Test 1' },
    { id: '2', date: '2026-01-20', amount: 100, description: 'Test 2' }
  ];

  beforeEach(() => {
    // Create temp directory for tests
    testDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-store-test-'));

    // Create directory structure
    const financesPath = path.join(testDataRoot, 'household', 'finance');
    fs.mkdirSync(financesPath, { recursive: true });

    // Write test config file
    fs.writeFileSync(
      path.join(financesPath, 'budget.config.yml'),
      yaml.dump(mockBudgetConfig)
    );

    // Create mock configService
    mockConfigService = {
      getDefaultHouseholdId: () => 'default',
      getHouseholdPath: (relativePath, householdId) => {
        const hid = householdId || 'default';
        const folderName = hid === 'default' ? 'household' : `household-${hid}`;
        return relativePath
          ? path.join(testDataRoot, folderName, relativePath)
          : path.join(testDataRoot, folderName);
      }
    };

    store = new YamlFinanceDatastore({ configService: mockConfigService });
  });

  afterEach(() => {
    // Clean up temp directory
    fs.rmSync(testDataRoot, { recursive: true, force: true });
  });

  describe('constructor', () => {
    it('throws if configService is missing', () => {
      expect(() => new YamlFinanceDatastore({})).toThrow('requires configService');
    });
  });

  describe('getBasePath', () => {
    it('returns correct path for default household', () => {
      const basePath = store.getBasePath();
      expect(basePath).toBe(path.join(testDataRoot, 'household', 'finance'));
    });

    it('returns correct path for specified household', () => {
      const basePath = store.getBasePath('other');
      expect(basePath).toBe(path.join(testDataRoot, 'household-other', 'finance'));
    });
  });

  describe('getBudgetConfig / saveBudgetConfig', () => {
    it('reads budget configuration', () => {
      const config = store.getBudgetConfig();
      expect(config).toEqual(mockBudgetConfig);
    });

    it('returns null for missing config', () => {
      const config = store.getBudgetConfig('nonexistent');
      expect(config).toBeNull();
    });

    it('saves budget configuration', () => {
      const newConfig = { ...mockBudgetConfig, updated: true };
      store.saveBudgetConfig(newConfig);

      const loaded = store.getBudgetConfig();
      expect(loaded.updated).toBe(true);
    });
  });

  describe('getCompiledFinances / saveCompiledFinances', () => {
    it('saves and retrieves compiled finances', () => {
      const finances = { budgets: { '2026-01-01': {} }, mortgage: { balance: 250000 } };

      store.saveCompiledFinances(finances);
      const loaded = store.getCompiledFinances();

      expect(loaded).toEqual(finances);
    });

    it('returns null when file does not exist', () => {
      const finances = store.getCompiledFinances('nonexistent');
      expect(finances).toBeNull();
    });
  });

  describe('getTransactions / saveTransactions', () => {
    it('saves and retrieves transactions for a budget period', () => {
      store.saveTransactions('2026-01-01', mockTransactions);

      const loaded = store.getTransactions('2026-01-01');
      expect(loaded).toEqual(mockTransactions);
    });

    it('creates directory structure when saving', () => {
      store.saveTransactions('2026-07-01', mockTransactions);

      const txnPath = path.join(store.getBasePath(), '2026-07-01', 'transactions.yml');
      expect(fs.existsSync(txnPath)).toBe(true);
    });

    it('returns null for missing transactions', () => {
      const transactions = store.getTransactions('2099-01-01');
      expect(transactions).toBeNull();
    });
  });

  describe('getAllTransactions', () => {
    it('loads transactions from multiple periods', () => {
      store.saveTransactions('2026-01-01', [mockTransactions[0]]);
      store.saveTransactions('2026-02-01', [mockTransactions[1]]);

      const all = store.getAllTransactions(['2026-01-01', '2026-02-01']);
      expect(all).toHaveLength(2);
    });

    it('skips periods with no transactions', () => {
      store.saveTransactions('2026-01-01', mockTransactions);

      const all = store.getAllTransactions(['2026-01-01', '2026-02-01']);
      expect(all).toEqual(mockTransactions);
    });
  });

  describe('getAccountBalances / saveAccountBalances', () => {
    const mockBalances = [
      { name: 'Checking', balance: 5000 },
      { name: 'Credit', balance: -500 }
    ];

    it('saves and retrieves account balances', () => {
      store.saveAccountBalances(mockBalances);

      const loaded = store.getAccountBalances();
      expect(loaded).toEqual(mockBalances);
    });
  });

  describe('getMortgageTransactions / saveMortgageTransactions', () => {
    const mockMortgageTxns = [
      { id: '1', date: '2026-01-01', amount: 2000 }
    ];

    it('saves and retrieves mortgage transactions', () => {
      store.saveMortgageTransactions(mockMortgageTxns);

      const loaded = store.getMortgageTransactions();
      expect(loaded).toEqual(mockMortgageTxns);
    });
  });

  describe('getMemos / getMemo / saveMemo', () => {
    it('saves and retrieves a memo', () => {
      store.saveMemo('123', 'This is a test memo');

      const memo = store.getMemo('123');
      expect(memo).toBe('This is a test memo');
    });

    it('retrieves all memos', () => {
      store.saveMemo('123', 'Memo 1');
      store.saveMemo('456', 'Memo 2');

      const memos = store.getMemos();
      expect(memos['123']).toBe('Memo 1');
      expect(memos['456']).toBe('Memo 2');
    });

    it('returns null for missing memo', () => {
      const memo = store.getMemo('nonexistent');
      expect(memo).toBeNull();
    });
  });

  describe('annotation writes never replace a file they could not read (SD05.1)', () => {
    const financeDir = () => path.join(testDataRoot, 'household', 'finance');
    const memoFile = () => path.join(financeDir(), 'transaction.memos.yml');
    const pairFile = () => path.join(financeDir(), 'transaction.pairs.yml');
    const snapshot = (file) => ({ bytes: fs.readFileSync(file), mode: fs.statSync(file).mode, mtimeMs: fs.statSync(file).mtimeMs });
    const expectUntouched = (file, before) => {
      expect(fs.readFileSync(file).equals(before.bytes)).toBe(true);
      expect(fs.statSync(file).mode).toBe(before.mode);
      expect(fs.statSync(file).mtimeMs).toBe(before.mtimeMs);
      expect(fs.readdirSync(financeDir()).filter(name => name.includes('.tmp') || name.includes('staging'))).toEqual([]);
    };

    const wrongShapes = [
      ['an empty file', ''],
      ['a null document', 'null\n'],
      ['a false document', 'false\n'],
      ['malformed YAML', 'a: [1, 2\n  b: {\n'],
      ['an empty array', '[]\n'],
      ['a string scalar', 'just text\n'],
      ['a list value', "'1':\n  - a\n  - b\n"],
      ['a number scalar', '5\n'],
      ['a date document', '2026-01-01\n'],
      ['a binary document', '!!binary aGVsbG8=\n'],
      ['a date as a memo', "'1': 2026-01-01\n'2': kept\n"],
      ['a binary memo', "'1': !!binary aGVsbG8=\n'2': kept\n"],
    ];

    for (const [label, content] of wrongShapes) {
      it(`refuses to save a memo over ${label}`, () => {
        fs.writeFileSync(memoFile(), content);
        const before = snapshot(memoFile());
        expect(() => store.saveMemo('999', 'new memo')).toThrow(/transaction\.memos/);
        expectUntouched(memoFile(), before);
      });
    }

    for (const [label, entry] of [['a date', '2026-01-01'], ['a binary value', '!!binary aGVsbG8='], ['a list', '[a, b]']]) {
      it(`refuses to replace a memo that is ${label}`, () => {
        fs.writeFileSync(memoFile(), `'1': ${entry}\n'2': kept\n`);
        const before = snapshot(memoFile());
        expect(() => store.saveMemo('1', 'new memo')).toThrow(expect.objectContaining({ code: 'FINANCE_STORE_INVALID' }));
        expectUntouched(memoFile(), before);
      });
    }

    it.skipIf(process.getuid?.() === 0)('refuses to save a memo when the file cannot be read', () => {
      fs.writeFileSync(memoFile(), "'1': kept\n");
      fs.chmodSync(memoFile(), 0o000);
      const before = { mode: fs.statSync(memoFile()).mode, mtimeMs: fs.statSync(memoFile()).mtimeMs };
      try {
        expect(() => store.saveMemo('999', 'new memo')).toThrow();
        expect(fs.statSync(memoFile()).mode).toBe(before.mode);
        expect(fs.statSync(memoFile()).mtimeMs).toBe(before.mtimeMs);
      } finally {
        fs.chmodSync(memoFile(), 0o600);
      }
      expect(fs.readFileSync(memoFile(), 'utf8')).toBe("'1': kept\n");
    });

    it('creates the memo file only when it is absent', () => {
      expect(fs.existsSync(memoFile())).toBe(false);
      store.saveMemo('1', 'first');
      expect(yaml.load(fs.readFileSync(memoFile(), 'utf8'))).toEqual({ 1: 'first' });
    });

    it('keeps every existing memo, including empty and dated ones', () => {
      fs.writeFileSync(memoFile(), yaml.dump({ 1: 'kept', 2: null, 3: { memo: 'x', effectiveDate: '2026-01-02' }, 4: { effectiveDate: '2026-01-03' } }));
      store.saveMemo('5', 'new');
      expect(yaml.load(fs.readFileSync(memoFile(), 'utf8'))).toEqual({
        1: 'kept', 2: null, 3: { memo: 'x', effectiveDate: '2026-01-02' }, 4: { effectiveDate: '2026-01-03' }, 5: 'new'
      });
    });

    it('keeps hand-written memos with unquoted dates and unknown fields', () => {
      fs.writeFileSync(memoFile(), [
        "'1': kept", "'2':", "'3': {memo: x, effectiveDate: 2026-01-02, note: kept}", "'4': 12", "'5': {effectiveDate: 2026-01-03}", ''
      ].join('\n'));
      store.saveMemo('5', { memo: 'new', effectiveDate: '2026-01-04' });
      store.saveMemo('6', 'added');
      expect(yaml.load(fs.readFileSync(memoFile(), 'utf8'))).toEqual({
        1: 'kept',
        2: null,
        3: { memo: 'x', effectiveDate: new Date('2026-01-02'), note: 'kept' },
        4: 12,
        5: { memo: 'new', effectiveDate: '2026-01-04' },
        6: 'added'
      });
    });

    it('preserves unknown memo fields and updates the actual extension in place', () => {
      const source = memoFile().replace(/\.yml$/, '.yaml');
      fs.writeFileSync(source, '"1": {memo: old, custom: kept, effectiveDate: old}\n');
      store.saveMemo('1', 'changed');
      expect(fs.existsSync(memoFile())).toBe(false);
      expect(yaml.load(fs.readFileSync(source, 'utf8'))).toEqual({1: {memo: 'changed', custom: 'kept'}});
      store.saveMemo('1', {effectiveDate: '2026-01-12'});
      expect(yaml.load(fs.readFileSync(source, 'utf8'))).toEqual({1: {custom:'kept',effectiveDate:'2026-01-12'}});
    });

    it('keeps a .yaml pair list in the original file', () => {
      const source = pairFile().replace(/\.yml$/, '.yaml');
      fs.writeFileSync(source, '- {debit: 1, credit: 2}\n');
      store.addPair({debit:3,credit:4});
      store.removePair(1,2);
      expect(fs.existsSync(pairFile())).toBe(false);
      expect(yaml.load(fs.readFileSync(source, 'utf8'))).toEqual([{debit:3,credit:4}]);
    });

    it('refuses bulk annotation replacement on damaged files', () => {
      const settled = path.join(path.dirname(pairFile()), 'categorization.settled.yml');
      for (const file of [pairFile(), settled]) fs.writeFileSync(file, '[broken');
      expect(() => store.savePairs([])).toThrow();
      expect(() => store.saveCategorizationSettled({})).toThrow();
      for (const file of [pairFile(), settled]) expect(fs.readFileSync(file, 'utf8')).toBe('[broken');
    });

    it('keeps both memos when two saves are started together', async () => {
      await Promise.all([
        Promise.resolve().then(() => store.saveMemo('1', 'one')),
        Promise.resolve().then(() => store.saveMemo('2', 'two')),
      ]);
      expect(yaml.load(fs.readFileSync(memoFile(), 'utf8'))).toEqual({ 1: 'one', 2: 'two' });
    });

    const wrongPairShapes = [
      ['malformed YAML', '- debit: [1\n'],
      ['an empty file', ''],
      ['a mapping', 'debit: 1\ncredit: 2\n'],
      ['a list of scalars', '- 1\n- 2\n'],
    ];

    for (const [label, content] of wrongPairShapes) {
      it(`refuses to remove a pair from ${label}`, () => {
        fs.writeFileSync(pairFile(), content);
        const before = snapshot(pairFile());
        expect(() => store.removePair(7, 8)).toThrow(/transaction\.pairs/);
        expectUntouched(pairFile(), before);
      });

      it(`refuses to add a pair to ${label}`, () => {
        fs.writeFileSync(pairFile(), content);
        const before = snapshot(pairFile());
        expect(() => store.addPair({ debit: 7, credit: 8, desc: '' })).toThrow(/transaction\.pairs/);
        expectUntouched(pairFile(), before);
      });
    }

    it('writes nothing when the pair to remove is not there', () => {
      fs.writeFileSync(pairFile(), '# hand-written note\n- debit: 1\n  credit: 2\n  desc: kept\n');
      const before = snapshot(pairFile());
      store.removePair(7, 8);
      expectUntouched(pairFile(), before);
    });

    it('writes nothing when removing a pair and no file exists', () => {
      store.removePair(7, 8);
      expect(fs.existsSync(pairFile())).toBe(false);
    });

    it('writes nothing when the pair to add is already there', () => {
      fs.writeFileSync(pairFile(), '# note\n- debit: 1\n  credit: 2\n  desc: kept\n');
      const before = snapshot(pairFile());
      store.addPair({ debit: 1, credit: 2, desc: 'again' });
      expectUntouched(pairFile(), before);
    });

    it('adds and removes pairs in a readable list', () => {
      store.addPair({ debit: 1, credit: 2, desc: 'a' });
      store.addPair({ debit: 3, credit: 4, desc: 'b' });
      store.removePair(1, 2);
      expect(yaml.load(fs.readFileSync(pairFile(), 'utf8'))).toEqual([{ debit: 3, credit: 4, desc: 'b' }]);
    });
  });

  describe('applyMemos', () => {
    it('applies memos to transactions', () => {
      store.saveMemo('1', 'Memo for transaction 1');

      const transactions = [...mockTransactions];
      const result = store.applyMemos(transactions);

      expect(result[0].memo).toBe('Memo for transaction 1');
      expect(result[1].memo).toBeUndefined();
    });
  });

  describe('getCategorizationConfig', () => {
    it('returns categorization config', () => {
      const gptConfig = { validTags: ['Groceries'], chat: [] };
      const gptPath = path.join(store.getBasePath(), 'gpt.yml');
      fs.writeFileSync(gptPath, yaml.dump(gptConfig));

      const config = store.getCategorizationConfig();
      expect(config).toEqual(gptConfig);
    });

    it('returns null when config is missing', () => {
      const config = store.getCategorizationConfig('nonexistent');
      expect(config).toBeNull();
    });
  });

  describe('exists', () => {
    it('returns true when budget config exists', () => {
      expect(store.exists()).toBe(true);
    });

    it('returns false when budget config does not exist', () => {
      expect(store.exists('nonexistent')).toBe(false);
    });
  });

  describe('listBudgetPeriods', () => {
    it('lists directories with transactions', () => {
      store.saveTransactions('2026-01-01', mockTransactions);
      store.saveTransactions('2026-02-01', mockTransactions);

      const periods = store.listBudgetPeriods();
      expect(periods).toContain('2026-01-01');
      expect(periods).toContain('2026-02-01');
    });

    it('filters out non-date directories', () => {
      // Create a non-date directory
      const badPath = path.join(store.getBasePath(), 'not-a-date');
      fs.mkdirSync(badPath, { recursive: true });

      store.saveTransactions('2026-01-01', mockTransactions);

      const periods = store.listBudgetPeriods();
      expect(periods).toContain('2026-01-01');
      expect(periods).not.toContain('not-a-date');
    });

    it('returns sorted list', () => {
      store.saveTransactions('2026-03-01', mockTransactions);
      store.saveTransactions('2026-01-01', mockTransactions);
      store.saveTransactions('2026-02-01', mockTransactions);

      const periods = store.listBudgetPeriods();
      expect(periods).toEqual(['2026-01-01', '2026-02-01', '2026-03-01']);
    });

    it('returns empty array for nonexistent path', () => {
      const periods = store.listBudgetPeriods('nonexistent');
      expect(periods).toEqual([]);
    });
  });
});
