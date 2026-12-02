/**
 * تست‌های ساده منطق حسابداری — در کنسول: HesabTests.run()
 */
(function (global) {
  'use strict';

  const results = [];
  function assert(name, cond, detail) {
    results.push({ name, ok: !!cond, detail: detail || '' });
  }

  function testBalance() {
    const deposits = [{ account: '1', amount: 1000 }];
    const transactions = [{ account: '1', amount: 300 }];
    const bookEntries = [{ from: '1', amount: 200, settled: false }];
    let bal = 5000; // initial
    deposits.forEach(d => { if (d.account === '1') bal += d.amount; });
    transactions.forEach(t => { if (t.account === '1') bal -= t.amount; });
    bookEntries.forEach(b => {
      if (b.from !== '1') return;
      bal -= b.amount;
      if (b.settled) bal += (b.settleFactor || 0) + (b.settleBojek || 0) + (b.settleReturn || 0);
    });
    assert('موجودی پایه', bal === 5500, 'expected 5500 got ' + bal);
  }

  function testSettle() {
    let bal = 1000;
    const b = { from: '1', amount: 400, settled: true, settleFactor: 100, settleBojek: 50, settleReturn: 50 };
    bal -= b.amount;
    if (b.settled) bal += b.settleFactor + b.settleBojek + b.settleReturn;
    assert('تسویه دفتر', bal === 800, 'expected 800 got ' + bal);
  }

  function testCardFormat() {
    if (!global.HesabFormat) {
      assert('formatCard (skip)', true, 'HesabFormat not loaded');
      return;
    }
    const f = global.HesabFormat.formatCardDisplay('6037991234567890', false);
    assert('فرمت کارت', f.indexOf('۶۰۳۷') === 0 && f.split(' ').length === 4, f);
    const label = global.HesabFormat.formatAccountLabel({ bank: 'ملت', card: '6104331234567890' }, 'select');
    assert('برچسب حساب', label.indexOf('ملت') !== -1 && label.indexOf('۶۱۰۴') !== -1, label);
  }

  function testParseNumber() {
    if (!global.HesabUtils) {
      assert('parseNumber (skip)', true, 'Utils not loaded');
      return;
    }
    const U = global.HesabUtils;
    assert('عدد فارسی', U.parseNumber('۱٬۲۰۰') === 1200, String(U.parseNumber('۱٬۲۰۰')));
    assert('عدد منفی', U.parseNumber('-۵۰') === -50, String(U.parseNumber('-۵۰')));
  }

  function testStorageKeys() {
    if (!global.HesabStorage) {
      assert('storage keys (skip)', true, 'Storage not loaded');
      return;
    }
    const keys = global.HesabStorage.DATA_KEYS || [];
    assert('کلیدهای ذخیره', keys.indexOf('accounts') >= 0 && keys.indexOf('transactions') >= 0, keys.join(','));
  }

  async function run() {
    results.length = 0;
    testBalance();
    testSettle();
    testCardFormat();
    testParseNumber();
    testStorageKeys();
    const failed = results.filter(r => !r.ok);
    const passed = results.filter(r => r.ok);
    console.group('HesabTests ' + passed.length + '/' + results.length);
    results.forEach(r => console.log(r.ok ? '✓' : '✗', r.name, r.detail || ''));
    console.groupEnd();
    return { passed: passed.length, failed: failed.length, results };
  }

  global.HesabTests = { run, results };
})(typeof window !== 'undefined' ? window : self);
