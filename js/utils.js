/**
 * HesabUtils — ابزارهای مشترک + قانون یکپارچه نمایش حساب
 * نسخه: 3.0.0
 */
(function (global) {
  'use strict';

  const APP_VERSION = '3.4.1';
  const APP_VERSION_FA = '۳.۴.۱';

  const Utils = {
    toEnglishDigits(str) {
      const map = {'۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9','٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9'};
      return String(str ?? '').replace(/[۰-۹٠-٩]/g, m => map[m]);
    },
    parseNumber(str) {
      if (str === null || str === undefined || str === '') return 0;
      let cleaned = this.toEnglishDigits(String(str)).replace(/٫/g, '.').replace(/[^\d.-]/g, '');
      const num = Number(cleaned);
      return Number.isFinite(num) ? num : 0;
    },
    formatNumber(num) {
      if (num === null || num === undefined || num === '') return '۰';
      const n = this.parseNumber(num);
      if (!Number.isFinite(n)) return this.toPersianNumber(num);
      return this.toPersianNumber(Math.round(n) === n ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { maximumFractionDigits: 2 }));
    },
    toPersianNumber(num) {
      const digits = ['۰','۱','۲','۳','۴','۵','۶','۷','۸','۹'];
      return String(num ?? '').replace(/\d/g, d => digits[+d]);
    },
    escapeHtml(str) {
      if (str === null || str === undefined) return '';
      const div = document.createElement('div');
      div.textContent = String(str);
      return div.innerHTML;
    },
    /** ساخت HTML امن‌تر از قطعات از قبل escape‌شده */
    safeHtml(strings, ...values) {
      return strings.reduce((out, s, i) => out + s + (i < values.length ? values[i] : ''), '');
    },
    showToast(msg, type = 'success') {
      const existing = document.querySelector('.toast');
      if (existing) existing.remove();
      const t = document.createElement('div');
      t.className = `toast ${type}`;
      const icons = { success: '✅', error: '❌', warning: '⚠️' };
      t.textContent = `${icons[type] || ''} ${msg}`;
      document.body.appendChild(t);
      setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 400); }, 3000);
    },
    formatDate(dateStr) {
      if (!dateStr) return '—';
      const s = String(dateStr).trim().replace(/[.\s]/g, '-').replace(/\//g, '-');
      const parts = s.split('-');
      if (parts.length === 3) return this.toPersianNumber(parts[0]) + '/' + this.toPersianNumber(parts[1]) + '/' + this.toPersianNumber(parts[2]);
      return this.toPersianNumber(dateStr);
    },
    /** نمایش ساعت از ISO یا Date — مثلاً ۱۴:۳۵ */
    formatTime(isoOrDate) {
      if (!isoOrDate) return '';
      try {
        const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
        if (isNaN(d.getTime())) return '';
        const h = String(d.getHours()).padStart(2, '0');
        const m = String(d.getMinutes()).padStart(2, '0');
        return this.toPersianNumber(h + ':' + m);
      } catch (_) { return ''; }
    },
    gregorianToJalali(gy, gm, gd) {
      let g_y = gy - 1600, g_m = gm - 1, g_d = gd - 1;
      const g_days_in_month = [31,28,31,30,31,30,31,31,30,31,30,31];
      let g_day_no = 365 * g_y + Math.floor((g_y + 3) / 4) - Math.floor((g_y + 99) / 100) + Math.floor((g_y + 399) / 400);
      for (let i = 0; i < g_m; ++i) g_day_no += g_days_in_month[i];
      if (g_m > 1 && ((gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0)) g_day_no++;
      g_day_no += g_d;
      let j_day_no = g_day_no - 79;
      const j_np = Math.floor(j_day_no / 12053);
      j_day_no %= 12053;
      let jy = 979 + 33 * j_np + 4 * Math.floor(j_day_no / 1461);
      j_day_no %= 1461;
      if (j_day_no >= 366) {
        jy += Math.floor((j_day_no - 1) / 365);
        j_day_no = (j_day_no - 1) % 365;
      }
      const j_days_in_month = [31,31,31,31,31,31,30,30,30,30,30,29];
      let jm = 0;
      for (; jm < 11 && j_day_no >= j_days_in_month[jm]; ++jm) j_day_no -= j_days_in_month[jm];
      return [jy, jm + 1, j_day_no + 1];
    },
    jalaliToGregorian(jy, jm, jd) {
      let jy2 = jy - 979, jm2 = jm - 1, jd2 = jd - 1;
      let j_day_no = 365 * jy2 + Math.floor(jy2 / 33) * 8 + Math.floor(((jy2 % 33) + 3) / 4);
      for (let i = 0; i < jm2; ++i) j_day_no += i < 6 ? 31 : 30;
      j_day_no += jd2;
      let g_day_no = j_day_no + 79;
      let gy = 1600 + 400 * Math.floor(g_day_no / 146097);
      g_day_no %= 146097;
      let leap = true;
      if (g_day_no >= 36525) {
        g_day_no--;
        gy += 100 * Math.floor(g_day_no / 36524);
        g_day_no %= 36524;
        if (g_day_no >= 365) g_day_no++;
        else leap = false;
      }
      gy += 4 * Math.floor(g_day_no / 1461);
      g_day_no %= 1461;
      if (g_day_no >= 366) {
        leap = false;
        g_day_no--;
        gy += Math.floor(g_day_no / 365);
        g_day_no %= 365;
      }
      const g_days_in_month = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
      let gm = 0;
      for (; gm < 12 && g_day_no >= g_days_in_month[gm]; ++gm) g_day_no -= g_days_in_month[gm];
      return [gy, gm + 1, g_day_no + 1];
    },
    isJalaliLeapYear(y) {
      const g = this.jalaliToGregorian(y, 12, 30);
      const j = this.gregorianToJalali(g[0], g[1], g[2]);
      return j[0] === y && j[1] === 12 && j[2] === 30;
    },
    jalaliMonthLength(y, m) {
      if (m <= 6) return 31;
      if (m <= 11) return 30;
      return this.isJalaliLeapYear(y) ? 30 : 29;
    },

    /** کلید قابل‌مقایسه برای تاریخ شمسی: YYYYMMDD عددی */
    normalizeDateKey(dateStr) {
      if (!dateStr) return 0;
      const s = this.toEnglishDigits(String(dateStr)).trim()
        .replace(/[.\-\s]/g, '/');
      const parts = s.split('/').filter(Boolean);
      if (parts.length < 3) return 0;
      const y = parseInt(parts[0], 10) || 0;
      const m = parseInt(parts[1], 10) || 0;
      const d = parseInt(parts[2], 10) || 0;
      return y * 10000 + m * 100 + d;
    },
    /** زمان برای مرتب‌سازی از createdAt / time / id */
    parseSortTime(item) {
      if (!item) return 0;
      if (item.createdAt) {
        const t = Date.parse(item.createdAt);
        if (!isNaN(t)) return t;
      }
      if (item.time) {
        const t = Date.parse(item.time);
        if (!isNaN(t)) return t;
      }
      // idهایی مثل dep_1701234567890_xxx
      const id = String(item.id || '');
      const m = id.match(/_(\d{12,13})_/);
      if (m) return parseInt(m[1], 10);
      const m2 = id.match(/(\d{12,13})/);
      if (m2) return parseInt(m2[1], 10);
      if (typeof item._idx === 'number') return item._idx;
      return 0;
    },
    getToday() {
      const d = new Date();
      const [y, m, day] = this.gregorianToJalali(d.getFullYear(), d.getMonth() + 1, d.getDate());
      return y + '/' + String(m).padStart(2, '0') + '/' + String(day).padStart(2, '0');
    },
    toDateStr(year, month, day) {
      return parseInt(year, 10) + '/' + String(parseInt(month, 10)).padStart(2, '0') + '/' + String(parseInt(day, 10)).padStart(2, '0');
    },
    isValidDate(str) {
      if (!str) return true;
      const m = String(str).match(/^(\d{4})\/(\d{2})\/(\d{2})$/);
      if (!m) return false;
      const y = +m[1], mo = +m[2], d = +m[3];
      if (mo < 1 || mo > 12 || d < 1) return false;
      if (mo <= 6 && d > 31) return false;
      if (mo >= 7 && mo <= 11 && d > 30) return false;
      if (mo === 12 && d > this.jalaliMonthLength(y, 12)) return false;
      return true;
    }
  };

  /** شماره کارت: گروه‌های ۴تایی، ارقام فارسی، اختیاری LTR برای select */
  function formatCardDisplay(card, forSelect) {
    const digits = Utils.toEnglishDigits(String(card || '')).replace(/\D/g, '');
    if (!digits) return '';
    const groups = digits.match(/.{1,4}/g) || [];
    const pretty = Utils.toPersianNumber(groups.join(' '));
    if (forSelect) return '\u202A' + pretty + '\u202C';
    return pretty;
  }

  /**
   * قانون یکپارچه نمایش حساب
   * mode: 'select' | 'list' | 'short'
   * select → نام بانک — شماره کارت کامل
   * list   → برای متای لیست
   * short  → فقط ۴ رقم آخر
   */
  function formatAccountLabel(account, mode) {
    if (!account) return '—';
    const bank = account.bank || account.owner || 'حساب';
    const card = String(account.card || '').replace(/\D/g, '');
    const num = String(account.number || '').replace(/\s/g, '');
    if (mode === 'short') {
      const src = card.length >= 4 ? card.slice(-4) : (num.slice(-4) || '----');
      return '\u202A' + Utils.toPersianNumber(src) + '\u202C';
    }
    if (mode === 'select') {
      const cardShow = card
        ? formatCardDisplay(card, true)
        : ('\u202A' + Utils.toPersianNumber(num || '—') + '\u202C');
      return Utils.escapeHtml(bank) + ' — ' + cardShow;
    }
    // list
    return {
      bank: Utils.escapeHtml(bank),
      card: card ? formatCardDisplay(card) : '',
      number: Utils.toPersianNumber(num || '—'),
      owner: Utils.escapeHtml(account.owner || '')
    };
  }

  const BANK_BINS = [
    { prefixes: ['603799'], name: 'ملی', color: '#e53935', short: 'ملی' },
    { prefixes: ['589210', '604906'], name: 'سپه', color: '#1b5e20', short: 'سپه' },
    { prefixes: ['627648', '207177'], name: 'توسعه صادرات', color: '#1565c0', short: 'توسعه' },
    { prefixes: ['627961'], name: 'صنعت و معدن', color: '#37474f', short: 'صنعت' },
    { prefixes: ['603770', '639217'], name: 'کشاورزی', color: '#2e7d32', short: 'کشاورزی' },
    { prefixes: ['628023'], name: 'مسکن', color: '#ef6c00', short: 'مسکن' },
    { prefixes: ['627760'], name: 'پست بانک', color: '#0277bd', short: 'پست' },
    { prefixes: ['502908'], name: 'توسعه تعاون', color: '#00838f', short: 'تعاون' },
    { prefixes: ['627412'], name: 'اقتصاد نوین', color: '#6a1b9a', short: 'نوین' },
    { prefixes: ['622106', '639194', '627884'], name: 'پارسیان', color: '#c62828', short: 'پارسیان' },
    { prefixes: ['502229', '639347'], name: 'پاسارگاد', color: '#1b5e20', short: 'پاسارگاد' },
    { prefixes: ['627488', '502910'], name: 'کارآفرین', color: '#ad1457', short: 'کارآفرین' },
    { prefixes: ['621986'], name: 'سامان', color: '#00897b', short: 'سامان' },
    { prefixes: ['639346'], name: 'سینا', color: '#283593', short: 'سینا' },
    { prefixes: ['639607'], name: 'سرمایه', color: '#4527a0', short: 'سرمایه' },
    { prefixes: ['502806', '504706'], name: 'شهر', color: '#c62828', short: 'شهر' },
    { prefixes: ['502938'], name: 'دی', color: '#00695c', short: 'دی' },
    { prefixes: ['603769'], name: 'صادرات', color: '#f9a825', short: 'صادرات' },
    { prefixes: ['610433', '991975'], name: 'ملت', color: '#c62828', short: 'ملت' },
    { prefixes: ['627353', '585983'], name: 'تجارت', color: '#1565c0', short: 'تجارت' },
    { prefixes: ['589463'], name: 'رفاه', color: '#0277bd', short: 'رفاه' },
    { prefixes: ['627381'], name: 'انصار', color: '#2e7d32', short: 'انصار' },
    { prefixes: ['505785'], name: 'ایران زمین', color: '#6a1b9a', short: 'ا.زمین' },
    { prefixes: ['636214'], name: 'آینده', color: '#4527a0', short: 'آینده' },
    { prefixes: ['636949'], name: 'حکمت ایرانیان', color: '#37474f', short: 'حکمت' },
    { prefixes: ['505416'], name: 'گردشگری', color: '#e65100', short: 'گردشگری' },
    { prefixes: ['606373'], name: 'قوامین', color: '#1b5e20', short: 'قوامین' },
    { prefixes: ['639370'], name: 'مهراقتصاد', color: '#e64a19', short: 'مهر' }
  ];

  function detectBank(cardNumber) {
    const digits = Utils.toEnglishDigits(String(cardNumber || '')).replace(/\D/g, '');
    if (digits.length < 6) return null;
    for (const b of BANK_BINS) {
      if (b.prefixes.some(p => digits.startsWith(p))) return b;
    }
    return null;
  }

  global.HesabUtils = Utils;
  global.HesabFormat = { formatCardDisplay, formatAccountLabel, detectBank, BANK_BINS, APP_VERSION, APP_VERSION_FA };
})(typeof window !== 'undefined' ? window : self);
