/**
 * HesabReport — ساخت و خروجی گزارش (لایه جدا از UI)
 * نسخه: 3.1.0
 */
(function (global) {
  'use strict';

  let deps = null; // { DataStore, Utils, formatAccountLabel, formatMoney, moneyUnitLabel, getDateFromSelects, setDateToSelects, populateDateSelects }

  function attach(d) { deps = d; }

  function collectItems(filters) {
    const { DataStore, Utils } = deps;
    const { account, type, category, method, fromDate, toDate } = filters;
    const items = [];
    if (!type || type === 'deposit') {
      DataStore.deposits.forEach(d => {
        if (account && d.account !== account) return;
        if (method && d.method !== method) return;
        if (fromDate && d.date < fromDate) return;
        if (toDate && d.date > toDate) return;
        items.push({ date: d.date, type: 'واریزی', desc: d.sender || '', account: d.account, amount: d.amount, method: d.method || '', category: '', note: d.desc || '', settled: '' });
      });
    }
    if (!type || type === 'transaction') {
      DataStore.transactions.forEach(t => {
        if (account && t.account !== account) return;
        if (category && (t.category || '') !== category) return;
        if (method && t.method !== method) return;
        if (fromDate && t.date < fromDate) return;
        if (toDate && t.date > toDate) return;
        items.push({ date: t.date, type: 'هزینه', desc: t.desc || '', beneficiary: t.beneficiary || '', account: t.account, amount: t.amount, method: t.method || '', category: t.category || '', note: t.note || '', settled: '' });
      });
    }
    if (!type || type === 'book') {
      DataStore.bookEntries.forEach(b => {
        if (account && b.from !== account) return;
        if (fromDate && b.date < fromDate) return;
        if (toDate && b.date > toDate) return;
        const rem = (Number(b.amount) || 0) - (Number(b.settleFactor) || 0) - (Number(b.settleBojek) || 0) - (Number(b.settleReturn) || 0);
        items.push({ date: b.date, type: 'دفتر', desc: b.recipient || '', account: b.from, amount: b.amount, method: '', category: '', note: b.reason || '', settled: b.settled ? 'تسویه' : ('مانده ' + Utils.formatNumber(rem)) });
      });
    }
    items.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return items;
  }

  function summarize(items) {
    const { Utils } = deps;
    const totalDep = items.filter(i => i.type === 'واریزی').reduce((s, i) => s + Utils.parseNumber(i.amount), 0);
    const totalTx = items.filter(i => i.type === 'هزینه').reduce((s, i) => s + Utils.parseNumber(i.amount), 0);
    const totalBook = items.filter(i => i.type === 'دفتر').reduce((s, i) => s + Utils.parseNumber(i.amount), 0);
    return { totalDep, totalTx, totalBook, count: items.length };
  }

  function buildHtmlTable(items, meta) {
    const { Utils, formatMoney, moneyUnitLabel } = deps;
    const unit = moneyUnitLabel();
    const rows = items.map(i =>
      `<tr>
        <td>${Utils.formatDate(i.date)}</td>
        <td>${Utils.escapeHtml(i.type)}</td>
        <td>${Utils.escapeHtml(i.desc)}</td>
        <td dir="ltr">${Utils.escapeHtml(i.account)}</td>
        <td>${Utils.formatNumber(i.amount)}</td>
        <td>${Utils.escapeHtml(i.method || i.category || i.settled || '')}</td>
        <td>${Utils.escapeHtml(i.note || '')}</td>
      </tr>`
    ).join('');
    return `<div class="report-summary">
      <div class="rs-row"><span>تعداد</span><strong>${Utils.toPersianNumber(meta.count)}</strong></div>
      <div class="rs-row"><span>جمع واریزی</span><strong class="pos">${formatMoney(meta.totalDep)} ${unit}</strong></div>
      <div class="rs-row"><span>جمع هزینه</span><strong class="neg">${formatMoney(meta.totalTx)} ${unit}</strong></div>
      <div class="rs-row"><span>جمع دفتر</span><strong style="color:var(--info)">${formatMoney(meta.totalBook)} ${unit}</strong></div>
    </div>
    <div class="table-wrap"><table class="report-table">
      <thead><tr><th>تاریخ</th><th>نوع</th><th>شرح</th><th>حساب</th><th>مبلغ</th><th>جزئیات</th><th>یادداشت</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="7">موردی نیست</td></tr>'}</tbody>
    </table></div>`;
  }

  function toCSV(items) {
    const { Utils } = deps;
    const header = ['تاریخ', 'نوع', 'شرح', 'ذینفع', 'حساب', 'مبلغ', 'روش', 'دسته', 'یادداشت', 'وضعیت'];
    const lines = [header.join(',')];
    items.forEach(i => {
      const cells = [i.date, i.type, i.desc, i.beneficiary || '', i.account, i.amount, i.method, i.category, i.note, i.settled]
        .map(c => '"' + String(c ?? '').replace(/"/g, '""') + '"');
      lines.push(cells.join(','));
    });
    return '\ufeff' + lines.join('\n');
  }

  global.HesabReport = { attach, collectItems, summarize, buildHtmlTable, toCSV };
})(typeof window !== 'undefined' ? window : self);
