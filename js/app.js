const App = (function() {
    'use strict';

    const Utils = window.HesabUtils;
    const { formatCardDisplay, formatAccountLabel, detectBank, APP_VERSION, APP_VERSION_FA } = window.HesabFormat;
    const Storage = window.HesabStorage;

    // ---------- Crypto ----------
    async function hashPassword(password, salt) {
        const encoder = new TextEncoder();
        const data = encoder.encode(password + salt);
        const hashBuffer = await crypto.subtle.digest('SHA-256', data);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    }
    function generateSalt() {
        const array = new Uint8Array(16);
        crypto.getRandomValues(array);
        return Array.from(array).map(b => b.toString(16).padStart(2, '0')).join('');
    }

    // ---------- DataStore ----------
    const DataStore = {
        accounts: [], deposits: [], transactions: [], bookEntries: [], categories: [], archive: [],
        _initialized: false, _saving: false,
        makeId(prefix='id') {
            try { return `${prefix}_${crypto.randomUUID()}`; }
            catch (_) { return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2,10)}`; }
        },
        normalizeData() {
            const ensureId = (arr, prefix) => {
                if (!Array.isArray(arr)) return [];
                const seen = new Set();
                return arr.map(item => {
                    const x = (item && typeof item === 'object') ? {...item} : {};
                    let id = String(x.id || '').trim();
                    if (!id || seen.has(id)) id = this.makeId(prefix);
                    seen.add(id); x.id = id;
                    return x;
                });
            };
            this.accounts = ensureId(this.accounts, 'acc');
            this.deposits = ensureId(this.deposits, 'dep');
            this.transactions = ensureId(this.transactions, 'txn');
            this.bookEntries = ensureId(this.bookEntries, 'book');
            this.categories = Array.isArray(this.categories) ? this.categories.map(String).filter(Boolean) : [];
            if (!this.categories.length) this.categories = ['خرید','فروش','حقوق','اجاره','سایر'];
            const cleanAccNum = (n) => Utils.toEnglishDigits(String(n ?? '')).replace(/\D/g, '').trim();
            const normalizeStoredDate = (dateStr) => {
                if (!dateStr) return '';
                const s = Utils.toEnglishDigits(String(dateStr)).trim().replace(/[.\-\s]/g, '/');
                const p = s.split('/').filter(Boolean);
                if (p.length < 3) return String(dateStr);
                const y = parseInt(p[0], 10), m = parseInt(p[1], 10), d = parseInt(p[2], 10);
                if (!y || !m || !d) return String(dateStr);
                return y + '/' + String(m).padStart(2, '0') + '/' + String(d).padStart(2, '0');
            };
            this.accounts.forEach(a => {
                // شماره حساب بدون جداکننده سه‌رقمی — فقط ارقام
                a.number = cleanAccNum(a.number);
                a.card = String(a.card ?? '').replace(/\D/g, '').trim();
                a.bank = String(a.bank ?? '').trim();
                a.owner = String(a.owner ?? '').trim();
                if (Object.prototype.hasOwnProperty.call(a, 'initialBalance')) {
                    a.initialBalance = Utils.parseNumber(a.initialBalance);
                } else {
                    a.initialBalance = Utils.parseNumber(a.balance ?? 0);
                }
                a.balance = Utils.parseNumber(a.balance ?? a.initialBalance);
                a.desc = String(a.desc ?? '');
            });
            this.deposits.forEach((d, idx) => {
                d.amount = Utils.parseNumber(d.amount);
                d.date = normalizeStoredDate(d.date);
                d.account = cleanAccNum(d.account);
                if (!Array.isArray(d.receipts)) d.receipts = [];
                if (!d.createdAt) d.createdAt = null;
                if (d.seq == null) d.seq = idx + 1;
            });
            this.transactions.forEach((t, idx) => {
                t.amount = Utils.parseNumber(t.amount);
                t.date = normalizeStoredDate(t.date);
                t.account = cleanAccNum(t.account);
                if (!Array.isArray(t.receipts)) t.receipts = [];
                if (!t.createdAt) t.createdAt = null;
                if (t.seq == null) t.seq = idx + 1;
            });
            this.bookEntries.forEach(b => {
                b.from = cleanAccNum(b.from);
                b.amount = Utils.parseNumber(b.amount);
                b.settleFactor = Utils.parseNumber(b.settleFactor);
                b.settleBojek = Utils.parseNumber(b.settleBojek);
                b.settleReturn = Utils.parseNumber(b.settleReturn);
                b.settled = !!b.settled;
                b.date = String(b.date || '');
            });
        },
        async init() {
            if (this._initialized) return;
            try {
                const data = await Storage.loadAll();
                this.accounts = Array.isArray(data.accounts) ? data.accounts : [];
                this.deposits = Array.isArray(data.deposits) ? data.deposits : [];
                this.transactions = Array.isArray(data.transactions) ? data.transactions : [];
                this.bookEntries = Array.isArray(data.bookEntries) ? data.bookEntries : [];
                this.categories = Array.isArray(data.categories) && data.categories.length
                    ? data.categories : ['خرید','فروش','حقوق','اجاره','سایر'];
                this.archive = Array.isArray(data.archive) ? data.archive : [];
            } catch (e) {
                console.warn('Storage load failed', e);
                this.accounts = []; this.deposits = []; this.transactions = [];
                this.bookEntries = []; this.categories = ['خرید','فروش','حقوق','اجاره','سایر'];
                this.archive = [];
            }
            this.normalizeData();
            this.updateBalances(false);
            this._initialized = true;
            await this.save();
        },
        async save() {
            if (this._saving) return;
            this._saving = true;
            try {
                await Storage.saveAll({
                    accounts: this.accounts,
                    deposits: this.deposits,
                    transactions: this.transactions,
                    bookEntries: this.bookEntries,
                    categories: this.categories,
                    archive: this.archive || []
                });
            } catch (e) {
                if (e && e.name === 'QuotaExceededError') Utils.showToast('فضای ذخیره‌سازی پر شده؛ پشتیبان بگیرید.', 'error');
                else Utils.showToast('خطا در ذخیره‌سازی.', 'error');
            } finally { this._saving = false; }
        },
        findAccount(number) { return this.accounts.find(a => a.number === number); },
        getAccountBalance(number) {
            const a = this.findAccount(number);
            return a ? this.calculateAccountBalance(a) : 0;
        },
        calculateAccountBalance(account) {
            const num = account.number;
            let balance = Utils.parseNumber(account.initialBalance);
            this.deposits.forEach(d => { if (d.account === num) balance += Utils.parseNumber(d.amount); });
            this.transactions.forEach(t => { if (t.account === num) balance -= Utils.parseNumber(t.amount); });
            this.bookEntries.forEach(b => {
                if (b.from !== num) return;
                balance -= Utils.parseNumber(b.amount);
                if (b.settled) balance += Utils.parseNumber(b.settleFactor) + Utils.parseNumber(b.settleBojek) + Utils.parseNumber(b.settleReturn);
            });
            return balance;
        },
        getTotalBalance() { return this.accounts.reduce((s, a) => s + this.getAccountBalance(a.number), 0); },
        updateBalances(persist=true) {
            this.accounts.forEach(a => { a.balance = this.calculateAccountBalance(a); });
            if (persist) this.save();
        },
        hasAccount(number) { return !!this.findAccount(number); }
    };


    // ---------- State ----------
    const EditState = { type: null, id: null, settleId: null };
    let theme = localStorage.getItem('theme') || 'light';
    let currentPage = 'home';
    let txFilter = 'all';
    let homeAccountFilter = localStorage.getItem('homeAccountFilter') || '';
    let modalType = null;
    const searchTimeouts = {};
    let currencyUnit = localStorage.getItem('currencyUnit') || 'rial'; // rial | toman

    // رنگ‌های یکتا برای نمودارها (بدون تکرار)
    const CHART_COLORS = [
        '#4F46E5', '#059669', '#E11D48', '#0284C7', '#D97706',
        '#7C3AED', '#0D9488', '#BE185D', '#0369A1', '#B45309',
        '#DB2777', '#16A34A', '#DC2626', '#0891B2', '#CA8A04',
        '#9333EA', '#15803D', '#9F1239', '#1D4ED8', '#EA580C',
        '#C026D3', '#65A30D', '#F43F5E', '#0E7490', '#A16207'
    ];



    /** نمایش صحیح شماره کارت (چپ‌به‌راست، گروه‌های ۴تایی، ارقام فارسی) */


    function formatMoney(num) {
        let n = Utils.parseNumber(num);
        if (currencyUnit === 'toman') n = Math.round(n / 10);
        return Utils.formatNumber(n);
    }
    function moneyUnitLabel() {
        return currencyUnit === 'toman' ? 'تومان' : 'ریال';
    }
    function setCurrency(unit) {
        currencyUnit = unit === 'toman' ? 'toman' : 'rial';
        localStorage.setItem('currencyUnit', currencyUnit);
        const r = document.getElementById('curRialBtn');
        const t = document.getElementById('curTomanBtn');
        if (r) r.classList.toggle('active', currencyUnit === 'rial');
        if (t) t.classList.toggle('active', currencyUnit === 'toman');
        Utils.showToast('واحد پول: ' + moneyUnitLabel());
        refreshPage(currentPage);
    }
    function openSideMenu() {
        const ov = document.getElementById('sideMenuOverlay');
        if (ov) ov.style.display = 'flex';
        const r = document.getElementById('curRialBtn');
        const t = document.getElementById('curTomanBtn');
        if (r) r.classList.toggle('active', currencyUnit === 'rial');
        if (t) t.classList.toggle('active', currencyUnit === 'toman');
        renderBackupHistory();
    }
    function closeSideMenu() {
        const ov = document.getElementById('sideMenuOverlay');
        if (ov) ov.style.display = 'none';
    }

    // ---------- Swipe-down to close bottom sheets ----------
    function initSheetDrag(sheet) {
        if (!sheet || sheet.dataset.dragBound) return;
        sheet.dataset.dragBound = '1';
        let startY = 0, currentY = 0, dragging = false;
        const handle = sheet.querySelector('.modal-handle') || sheet;
        const onStart = (e) => {
            const t = e.touches ? e.touches[0] : e;
            startY = t.clientY;
            currentY = 0;
            dragging = true;
            sheet.style.transition = 'none';
        };
        const onMove = (e) => {
            if (!dragging) return;
            const t = e.touches ? e.touches[0] : e;
            currentY = Math.max(0, t.clientY - startY);
            if (currentY > 0) {
                sheet.style.transform = 'translateY(' + currentY + 'px)';
                if (e.cancelable) e.preventDefault();
            }
        };
        const onEnd = () => {
            if (!dragging) return;
            dragging = false;
            sheet.style.transition = 'transform 0.25s ease';
            if (currentY > 100) {
                sheet.style.transform = 'translateY(100%)';
                setTimeout(() => {
                    sheet.style.transform = '';
                    sheet.style.transition = '';
                    // close appropriate modal
                    if (sheet.id === 'sideMenu' || sheet.classList.contains('side-menu-sheet')) closeSideMenu();
                    else if (sheet.closest('#formModal')) closeModal();
                    else if (sheet.closest('#settleModal')) closeSettleModal();
                    else if (sheet.closest('#changePasswordModal')) closeChangePassword();
                    else if (sheet.closest('#accountSettingsModal')) closeAccountSettings();
                    else {
                        const ov = sheet.closest('.modal-overlay');
                        if (ov) ov.style.display = 'none';
                    }
                }, 200);
            } else {
                sheet.style.transform = '';
                setTimeout(() => { sheet.style.transition = ''; }, 250);
            }
        };
        handle.addEventListener('touchstart', onStart, { passive: true });
        sheet.addEventListener('touchmove', onMove, { passive: false });
        sheet.addEventListener('touchend', onEnd);
    }
    function bindAllSheets() {
        document.querySelectorAll('.modal-sheet, .side-menu-sheet').forEach(initSheetDrag);
    }
    // bind after DOM ready
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindAllSheets);
    else setTimeout(bindAllSheets, 0);



    // ---------- Date Helpers ----------
    function getCurrentJalaliYear() {
        const d = new Date();
        const [y] = Utils.gregorianToJalali(d.getFullYear(), d.getMonth() + 1, d.getDate());
        return y;
    }
    function populateDateSelects(container) {
        const year = getCurrentJalaliYear();
        const isReport = container && (container.id === 'page-report' || container.closest?.('#page-report'));
        container.querySelectorAll('select[id$="Year"]').forEach(sel => {
            if (sel.options.length > 1) return;
            if (isReport || sel.id.startsWith('report')) {
                const empty = document.createElement('option');
                empty.value = ''; empty.textContent = '—';
                sel.appendChild(empty);
            }
            for (let y = year - 5; y <= year + 1; y++) {
                const opt = document.createElement('option');
                opt.value = y; opt.textContent = Utils.toPersianNumber(y);
                sel.appendChild(opt);
            }
            if (!(isReport || sel.id.startsWith('report'))) sel.value = year;
        });
        container.querySelectorAll('select[id$="Month"]').forEach(sel => {
            if (sel.options.length > 1) return;
            if (isReport || sel.id.startsWith('report')) {
                const empty = document.createElement('option');
                empty.value = ''; empty.textContent = '—';
                sel.appendChild(empty);
            }
            for (let m = 1; m <= 12; m++) {
                const opt = document.createElement('option');
                opt.value = m; opt.textContent = Utils.toPersianNumber(String(m).padStart(2, '0'));
                sel.appendChild(opt);
            }
        });
        container.querySelectorAll('select[id$="Day"]').forEach(sel => {
            if (sel.options.length > 1) return;
            if (isReport || sel.id.startsWith('report')) {
                const empty = document.createElement('option');
                empty.value = ''; empty.textContent = '—';
                sel.appendChild(empty);
            }
            for (let d = 1; d <= 31; d++) {
                const opt = document.createElement('option');
                opt.value = d; opt.textContent = Utils.toPersianNumber(String(d).padStart(2, '0'));
                sel.appendChild(opt);
            }
        });
    }
    function setDateToSelects(prefix, dateStr) {
        const yEl = document.getElementById(prefix + 'Year');
        const mEl = document.getElementById(prefix + 'Month');
        const dEl = document.getElementById(prefix + 'Day');
        if (!dateStr) {
            // خالی = بدون فیلتر تاریخ
            if (yEl) yEl.value = '';
            if (mEl) mEl.value = '';
            if (dEl) dEl.value = '';
            return;
        }
        const parts = dateStr.split('/');
        if (yEl) yEl.value = parts[0] || '';
        if (mEl) mEl.value = parseInt(parts[1]) || '';
        if (dEl) dEl.value = parseInt(parts[2]) || '';
    }
    function getDateFromSelects(prefix) {
        const y = document.getElementById(prefix + 'Year')?.value;
        const m = document.getElementById(prefix + 'Month')?.value;
        const d = document.getElementById(prefix + 'Day')?.value;
        // اگر هر کدام خالی باشد → بدون فیلتر (null)
        if (!y || !m || !d) return null;
        return Utils.toDateStr(y, m, d);
    }
    function buildDateSelectHTML(prefix) {
        return `<div class="date-select-group" id="${prefix}DateGroup">
            <select id="${prefix}Year"></select><span class="sep">/</span>
            <select id="${prefix}Month"></select><span class="sep">/</span>
            <select id="${prefix}Day"></select>
        </div>`;
    }

    // ---------- Theme ----------
    function applyTheme(t) {
        theme = t;
        document.documentElement.setAttribute('data-theme', t);
        localStorage.setItem('theme', t);
        const icon = document.getElementById('themeIcon');
        if (icon) icon.className = t === 'dark' ? 'fas fa-sun' : 'fas fa-moon';
    }

    // ---------- Navigation ----------
    const pageTitles = { home: 'خانه', accounts: 'حساب‌ها', transactions: 'تراکنش‌ها', book: 'دفتر حساب', more: 'بیشتر', report: 'گزارش', archive: 'بایگانی', search: 'جستجو' };
    function navigate(page) {
        currentPage = page;
        closeSideMenu();
        document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
        const el = document.getElementById('page-' + page);
        if (el) el.classList.add('active');
        document.querySelectorAll('.nav-item[data-page]').forEach(n => {
            n.classList.toggle('active', n.dataset.page === page);
        });
        const title = document.getElementById('pageTitle');
        if (title) title.textContent = pageTitles[page] || page;
        // hide bottom nav only on archive/book (report stays in main nav)
        const nav = document.querySelector('.bottom-nav');
        const isSub = (page === 'archive' || page === 'book');
        if (nav) nav.style.display = isSub ? 'none' : '';
        refreshPage(page);
    }
    function refreshPage(page) {
        if (page === 'home') renderHome();
        else if (page === 'accounts') renderAccounts();
        else if (page === 'transactions') renderTransactions();
        else if (page === 'book') { navigate('home'); return; }
        else if (page === 'archive') renderArchive();
        else if (page === 'report') prepareReport();
        else if (page === 'search') focusGlobalSearch();
        else if (page === 'more') { openSideMenu(); navigate('home'); return; }
    }

    function renderMorePage() {
        const uname = localStorage.getItem('username') || '';
        const el = document.getElementById('profileUsernameInput');
        if (el) el.value = uname;
        ['profileNewPass','profileNewPass2','profileOldPass'].forEach(id => {
            const i = document.getElementById(id); if (i) i.value = '';
        });
        const err = document.getElementById('profileAccountError');
        if (err) err.style.display = 'none';
        updateAvatarUI();
        renderBackupHistory();
        updateBiometricUI();
    }

    function togglePasswordVisibility(inputId, btn) {
        const input = document.getElementById(inputId);
        if (!input) return;
        const isPass = input.type === 'password';
        input.type = isPass ? 'text' : 'password';
        const icon = btn.querySelector('i');
        if (icon) icon.className = isPass ? 'fas fa-eye-slash' : 'fas fa-eye';
    }

    function saveUsername() {
        const name = (document.getElementById('profileUsernameInput')?.value || '').trim();
        if (name.length < 2) { Utils.showToast('نام کاربری حداقل ۲ کاراکتر', 'error'); return; }
        localStorage.setItem('username', name);
        Utils.showToast('نام کاربری ذخیره شد');
    }

    function openAccountSettings() {
        const name = localStorage.getItem('username') || '';
        const input = document.getElementById('profileUsernameInput');
        if (input) input.value = name;
        const errEl = document.getElementById('profileAccountError');
        if (errEl) errEl.style.display = 'none';
        document.getElementById('profileNewPass').value = '';
        document.getElementById('profileNewPass2').value = '';
        document.getElementById('profileOldPass').value = '';
        updateAvatarUI();
        // refresh biometric buttons if available
        if (typeof updateBiometricUI === 'function') updateBiometricUI();
        document.getElementById('accountSettingsModal').style.display = 'flex';
    }
    function closeAccountSettings() {
        document.getElementById('accountSettingsModal').style.display = 'none';
    }

    async function saveAccountSettings() {
        const errEl = document.getElementById('profileAccountError');
        const showErr = (msg) => { if (errEl) { errEl.textContent = msg; errEl.style.display = 'block'; } };
        const name = (document.getElementById('profileUsernameInput')?.value || '').trim();
        if (name.length < 2) { showErr('نام کاربری حداقل ۲ کاراکتر'); return; }
        localStorage.setItem('username', name);

        const newP = document.getElementById('profileNewPass')?.value || '';
        const newP2 = document.getElementById('profileNewPass2')?.value || '';
        const oldP = document.getElementById('profileOldPass')?.value || '';

        if (newP || newP2) {
            if (newP.length < 3) { showErr('رمز جدید حداقل ۳ کاراکتر'); return; }
            if (newP !== newP2) { showErr('تکرار رمز مطابقت ندارد'); return; }
            const storedHash = localStorage.getItem('passwordHash');
            const storedSalt = localStorage.getItem('passwordSalt');
            if (storedHash && storedSalt) {
                const h = await hashPassword(oldP, storedSalt);
                if (h !== storedHash) { showErr('رمز فعلی اشتباه است'); return; }
            }
            const salt = generateSalt();
            const hash = await hashPassword(newP, salt);
            localStorage.setItem('passwordHash', hash);
            localStorage.setItem('passwordSalt', salt);
            document.getElementById('profileNewPass').value = '';
            document.getElementById('profileNewPass2').value = '';
            document.getElementById('profileOldPass').value = '';
        }
        if (errEl) errEl.style.display = 'none';
        Utils.showToast('تنظیمات حساب ذخیره شد');
    }

    function updateAvatarUI() {
        const data = localStorage.getItem('userAvatar');
        const preview = document.getElementById('userAvatarPreview');
        const placeholder = document.getElementById('userAvatarPlaceholder');
        const loginImg = document.getElementById('loginAvatarImg');
        const loginIcon = document.getElementById('loginAvatarIcon');
        if (data) {
            if (preview) { preview.src = data; preview.style.display = 'block'; }
            if (placeholder) placeholder.style.display = 'none';
            if (loginImg) { loginImg.src = data; loginImg.style.display = 'block'; }
            if (loginIcon) loginIcon.style.display = 'none';
        } else {
            if (preview) preview.style.display = 'none';
            if (placeholder) placeholder.style.display = 'flex';
            if (loginImg) loginImg.style.display = 'none';
            if (loginIcon) loginIcon.style.display = '';
        }
    }

    function setUserAvatar(e) {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) { Utils.showToast('فقط فایل تصویری', 'error'); return; }
        if (file.size > 2 * 1024 * 1024) { Utils.showToast('حجم عکس حداکثر ۲ مگابایت', 'error'); return; }
        const reader = new FileReader();
        reader.onload = function(ev) {
            // resize via canvas
            const img = new Image();
            img.onload = function() {
                const size = 256;
                const canvas = document.createElement('canvas');
                canvas.width = size; canvas.height = size;
                const ctx = canvas.getContext('2d');
                const min = Math.min(img.width, img.height);
                const sx = (img.width - min) / 2;
                const sy = (img.height - min) / 2;
                ctx.drawImage(img, sx, sy, min, min, 0, 0, size, size);
                const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
                try {
                    localStorage.setItem('userAvatar', dataUrl);
                    updateAvatarUI();
                    Utils.showToast('عکس ذخیره شد');
                } catch (err) {
                    Utils.showToast('فضای ذخیره‌سازی کافی نیست', 'error');
                }
            };
            img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
        e.target.value = '';
    }

    // ---------- Number / Card inputs ----------
    function formatNumberInput(e) {
        const input = e.target;
        const cursor = input.selectionStart;
        const oldLen = input.value.length;
        let num = Utils.parseNumber(input.value);
        input.value = Utils.formatNumber(num);
        const newLen = input.value.length;
        const newCursor = Math.max(0, cursor + (newLen - oldLen));
        try { input.setSelectionRange(newCursor, newCursor); } catch (_) {}
    }
    /** شماره حساب: فقط ارقام پشت‌سرهم، بدون هیچ جداکننده */
    function formatAccountNumberInput(e) {
        const input = e.target;
        // هرگز formatNumber / جداکننده سه‌رقمی اعمال نشود
        const cursor = input.selectionStart;
        const oldVal = input.value;
        const oldLen = oldVal.length;
        // فقط ارقام، بدون کاما، فاصله، نقطه و ...
        let digits = Utils.toEnglishDigits(oldVal).replace(/[^0-9]/g, '');
        // حداکثر ۳۰ رقم (شماره شبا/حساب)
        digits = digits.slice(0, 30);
        const pretty = Utils.toPersianNumber(digits);
        input.value = pretty;
        const newLen = pretty.length;
        // حفظ تقریبی مکان نشانگر
        let newCursor = cursor - (oldLen - newLen);
        if (newCursor < 0) newCursor = 0;
        if (newCursor > newLen) newCursor = newLen;
        try { input.setSelectionRange(newCursor, newCursor); } catch (_) {}
        input.setAttribute('dir', 'ltr');
        input.style.textAlign = 'left';
        input.style.letterSpacing = 'normal';
    }
    function formatCardInput(e) {
        let v = Utils.toEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 16);
        e.target.value = formatCardDisplay(v);
        e.target.setAttribute('dir', 'ltr');
        e.target.style.textAlign = 'left';
        updateBankDetectUI(v);
    }
    function updateBankDetectUI(cardDigits) {
        const box = document.getElementById('bankDetectBox');
        const bankInput = document.getElementById('f_accBank');
        if (!box) return;
        const bank = detectBank(cardDigits);
        if (!bank) {
            box.style.display = 'none';
            box.innerHTML = '';
            return;
        }
        box.style.display = 'flex';
        box.innerHTML = `<div class="bank-logo-badge" style="background:${bank.color}">${Utils.escapeHtml(bank.short)}</div>
            <div class="bank-detect-name">بانک ${Utils.escapeHtml(bank.name)}</div>`;
        if (bankInput && (!bankInput.value || bankInput.dataset.auto === '1')) {
            bankInput.value = bank.name;
            bankInput.dataset.auto = '1';
        }
    }

    // ---------- Account selects ----------
    function getAccountOptions(selected) {
        if (!DataStore.accounts.length) return '<option value="">حسابی وجود ندارد</option>';
        return DataStore.accounts.map(a => {
            const sel = a.number === selected ? 'selected' : '';
            return `<option value="${Utils.escapeHtml(a.number)}" ${sel}>${formatAccountLabel(a, 'select')}</option>`;
        }).join('');
    }
    function getCategoryOptions(selected) {
        return DataStore.categories.map(c => `<option value="${Utils.escapeHtml(c)}" ${c === selected ? 'selected' : ''}>${Utils.escapeHtml(c)}</option>`).join('');
    }

    // ==================== RENDER ====================
    function setHomeAccountFilter(val) {
        homeAccountFilter = val || '';
        localStorage.setItem('homeAccountFilter', homeAccountFilter);
        renderHome();
    }

    function fillHomeAccountSelect() {
        const sel = document.getElementById('homeAccountFilter');
        if (!sel) return;
        const cur = homeAccountFilter;
        sel.innerHTML = '<option value="">همه حساب‌ها</option>' + DataStore.accounts.map(a =>
            `<option value="${Utils.escapeHtml(a.number)}">${formatAccountLabel(a, 'select')}</option>`
        ).join('');
        if (cur && DataStore.hasAccount(cur)) sel.value = cur;
        else {
            if (cur) { homeAccountFilter = ''; localStorage.setItem('homeAccountFilter', ''); }
            sel.value = '';
        }
    }

    function renderHome() {
        DataStore.updateBalances(false);
        fillHomeAccountSelect();
        const filter = homeAccountFilter;
        const unit = moneyUnitLabel();

        let total;
        let balLabel = 'موجودی کل';
        if (filter) {
            total = DataStore.getAccountBalance(filter);
            balLabel = 'موجودی حساب';
        } else {
            total = DataStore.getTotalBalance();
        }

        const deps = filter ? DataStore.deposits.filter(d => d.account === filter) : DataStore.deposits;
        const txns = filter ? DataStore.transactions.filter(t => t.account === filter) : DataStore.transactions;
        const books = filter ? DataStore.bookEntries.filter(b => b.from === filter) : DataStore.bookEntries;

        const totalDep = deps.reduce((s, d) => s + Utils.parseNumber(d.amount), 0);
        const totalExp = txns.reduce((s, t) => s + Utils.parseNumber(t.amount), 0);
        const statsEl = document.getElementById('quickStats');
        if (statsEl) {
            statsEl.innerHTML = `
                <div class="stat-card balance-stat">
                    <div class="stat-label">${balLabel}</div>
                    <div class="stat-value">${formatMoney(total)}</div>
                    <div class="stat-unit">${unit}</div>
                </div>
                <div class="stat-card income">
                    <div class="stat-label">کل واریزی‌ها</div>
                    <div class="stat-value">${formatMoney(totalDep)}</div>
                    <div class="stat-unit">${unit}</div>
                </div>
                <div class="stat-card expense">
                    <div class="stat-label">کل هزینه‌ها</div>
                    <div class="stat-value">${formatMoney(totalExp)}</div>
                    <div class="stat-unit">${unit}</div>
                </div>
            `;
        }

        renderCategoryChart(txns);
        renderBookChart(books);
    }

    function buildLegendHTML(labels, data, colors, total) {
        const unit = moneyUnitLabel();
        const items = labels.map((l, i) => ({ l, v: data[i], c: colors[i % colors.length] }))
            .sort((a, b) => b.v - a.v);
        if (!items.length) return '<p class="summary-empty">هنوز داده‌ای ثبت نشده</p>';
        return `<div class="legend-list">${items.map(it => {
            const pct = total > 0 ? ((it.v / total) * 100).toFixed(1) : '0';
            return `<div class="legend-item-row">
                <span class="legend-dot" style="background:${it.c}"></span>
                <span class="legend-name">${Utils.escapeHtml(it.l)}</span>
                <span class="legend-amt">${formatMoney(it.v)} <small>${unit}</small></span>
                <span class="legend-pct">${Utils.toPersianNumber(pct)}٪</span>
            </div>`;
        }).join('')}</div>
        <div class="summary-total">جمع: <strong>${formatMoney(total)}</strong> ${unit}</div>`;
    }
    function ensureChartCenter() { /* charts removed */ }

    function renderCategoryChart(txns) {
        const list = txns || DataStore.transactions;
        const map = {};
        list.forEach(t => {
            const name = t.category || 'بدون دسته';
            map[name] = (map[name] || 0) + Utils.parseNumber(t.amount);
        });
        const labels = Object.keys(map);
        const data = Object.values(map);
        const total = data.reduce((s, v) => s + v, 0);
        const legendEl = document.getElementById('categoryLegend');
        if (!legendEl) return;
        if (!labels.length) {
            legendEl.innerHTML = '<p class="summary-empty">هنوز هزینه‌ای ثبت نشده</p>';
            return;
        }
        const colors = labels.map((_, i) => CHART_COLORS[i % CHART_COLORS.length]);
        legendEl.innerHTML = buildLegendHTML(labels, data, colors, total);
    }

    function renderBookChart(books) {
        const list = books || DataStore.bookEntries;
        const map = {};
        list.forEach(b => {
            const name = b.recipient || 'نامشخص';
            map[name] = (map[name] || 0) + Utils.parseNumber(b.amount);
        });
        const labels = Object.keys(map);
        const data = Object.values(map);
        const total = data.reduce((s, v) => s + v, 0);
        const legendEl = document.getElementById('bookLegend');
        if (!legendEl) return;
        if (!labels.length) {
            legendEl.innerHTML = '<p class="summary-empty">هنوز ثبتی در دفتر نیست</p>';
            return;
        }
        const colors = labels.map((_, i) => CHART_COLORS[(i + 5) % CHART_COLORS.length]);
        legendEl.innerHTML = buildLegendHTML(labels, data, colors, total);
    }

    function renderAccounts() {
        const search = (document.getElementById('searchAccounts')?.value || '').trim().toLowerCase();
        let list = DataStore.accounts;
        if (search) {
            list = list.filter(a =>
                (a.number || '').toLowerCase().includes(search) ||
                (a.bank || '').toLowerCase().includes(search) ||
                (a.owner || '').toLowerCase().includes(search) ||
                (a.card || '').includes(search) ||
                Utils.toPersianNumber(a.card || '').includes(search) ||
                Utils.toPersianNumber(a.number || '').includes(search)
            );
        }
        const container = document.getElementById('accountsList');
        const empty = document.getElementById('accountsEmpty');
        if (!list.length) {
            if (container) container.innerHTML = '';
            if (empty) empty.style.display = 'block';
            return;
        }
        if (empty) empty.style.display = 'none';
        if (container) {
            container.innerHTML = list.map(a => {
                const bal = DataStore.getAccountBalance(a.number);
                const balCls = bal >= 0 ? 'pos' : 'neg';
                const cardShow = a.card ? formatCardDisplay(a.card) : '';
                return `<div class="item-card">
                    <div class="item-card-header">
                        <div class="item-card-title">${Utils.escapeHtml(a.bank || 'حساب')}${a.owner ? ' — ' + Utils.escapeHtml(a.owner) : ''}</div>
                    </div>
                    <div class="acc-balance ${balCls}">${formatMoney(bal)} <small style="font-size:12px;font-weight:500;">${moneyUnitLabel()}</small></div>
                    <div class="item-card-meta">
                        <span><i class="fas fa-university"></i> <span dir="ltr" style="unicode-bidi:isolate;letter-spacing:normal">${Utils.toPersianNumber(String(a.number || '').replace(/\D/g, '') || '—')}</span></span>
                        ${cardShow ? `<span><i class="fas fa-credit-card"></i> <span dir="ltr" style="unicode-bidi:isolate">${cardShow}</span></span>` : ''}
                        ${a.desc ? `<span>${Utils.escapeHtml(a.desc)}</span>` : ''}
                    </div>
                    <div class="item-card-actions">
                        <button class="btn-edit" onclick="App.editItem('account','${a.id}')"><i class="fas fa-pen"></i> ویرایش</button>
                        <button class="btn-delete" onclick="App.deleteItem('account','${a.id}')"><i class="fas fa-trash"></i> حذف</button>
                    </div>
                </div>`;
            }).join('');
        }
    }

    function setTxFilter(type) {
        txFilter = type;
        document.querySelectorAll('.type-tab').forEach(t => t.classList.toggle('active', t.dataset.type === type));
        renderTransactions();
    }

    function renderTransactions() {
        const search = (document.getElementById('searchTransactions')?.value || '').trim().toLowerCase();
        let items = [];
        if (txFilter === 'all' || txFilter === 'deposit') {
            DataStore.deposits.forEach(d => items.push({ ...d, _type: 'deposit' }));
        }
        if (txFilter === 'all' || txFilter === 'transaction') {
            DataStore.transactions.forEach(t => items.push({ ...t, _type: 'transaction' }));
        }
        if (search) {
            items = items.filter(i =>
                (i.sender || '').toLowerCase().includes(search) ||
                (i.desc || '').toLowerCase().includes(search) ||
                (i.category || '').toLowerCase().includes(search) ||
                (i.account || '').toLowerCase().includes(search) ||
                (i.method || '').toLowerCase().includes(search) ||
                (i.note || '').toLowerCase().includes(search)
            );
        }
        // مرتب‌سازی: تاریخ (نزولی) → ساعت ثبت (نزولی) → شماره ترتیب (نزولی)
        items.forEach((it, i) => { it._idx = i; });
        items.sort((a, b) => {
            const da = Utils.normalizeDateKey(a.date);
            const db = Utils.normalizeDateKey(b.date);
            if (db !== da) return db - da;
            const ta = Utils.parseSortTime(a);
            const tb = Utils.parseSortTime(b);
            if (tb !== ta) return tb - ta;
            const sa = Number(a.seq) || 0;
            const sb = Number(b.seq) || 0;
            if (sb !== sa) return sb - sa;
            return String(b.id || '').localeCompare(String(a.id || ''));
        });
        const container = document.getElementById('transactionsList');
        const empty = document.getElementById('transactionsEmpty');
        if (!items.length) {
            if (container) container.innerHTML = '';
            if (empty) empty.style.display = '';
            return;
        }
        if (empty) empty.style.display = 'none';
        if (container) {
            container.innerHTML = items.map((i, idx) => {
                const isDep = i._type === 'deposit';
                const rcptCount = Array.isArray(i.receipts) ? i.receipts.length : 0;
                const rcptLabel = rcptCount ? `رسید (${Utils.toPersianNumber(rcptCount)})` : 'رسید';
                const rowNo = Utils.toPersianNumber(idx + 1);
                return `<div class="item-card">
                    <div class="item-card-header">
                        <div class="item-card-title"><span class="tx-row-no">${rowNo}</span> ${Utils.escapeHtml(isDep ? (i.sender || 'واریزی') : (i.beneficiary ? (i.beneficiary + (i.desc ? ' · ' + i.desc : '')) : (i.desc || i.category || 'هزینه')))}</div>
                        <div class="item-card-amount ${isDep ? 'pos' : 'neg'}">${isDep ? '+' : '−'}${Utils.formatNumber(i.amount)}</div>
                    </div>
                    <div class="item-card-meta">
                        <span><i class="fas fa-calendar"></i> ${Utils.formatDate(i.date)}${i.createdAt ? ' · ' + Utils.formatTime(i.createdAt) : ''}</span>
                        <span><i class="fas fa-university"></i> ${Utils.toPersianNumber(String(i.account || '').replace(/\D/g, ''))}</span>
                        ${i.method ? `<span><i class="fas fa-credit-card"></i> ${Utils.escapeHtml(i.method)}</span>` : ''}
                        ${!isDep && i.category ? `<span><i class="fas fa-tag"></i> ${Utils.escapeHtml(i.category)}</span>` : ''}
                    </div>
                    <div class="item-card-actions item-card-actions-tx">
                        <button class="btn-edit" onclick="App.editItem('${i._type}','${i.id}')"><i class="fas fa-pen"></i> ویرایش</button>
                        <button class="btn-receipt" onclick="App.showReceipts('${i._type}','${i.id}')" title="رسیدها"><i class="fas fa-receipt"></i> ${rcptLabel}</button>
                        <button class="btn-delete btn-delete-sm" onclick="App.deleteItem('${i._type}','${i.id}')" title="حذف"><i class="fas fa-trash"></i></button>
                    </div>
                </div>`;
            }).join('');
        }
    }

    function renderBook() {
        const search = (document.getElementById('searchBook')?.value || '').trim().toLowerCase();
        let list = [...DataStore.bookEntries];
        if (search) {
            list = list.filter(b =>
                (b.recipient || '').toLowerCase().includes(search) ||
                (b.from || '').toLowerCase().includes(search) ||
                (b.reason || '').toLowerCase().includes(search) ||
                (b.card || '').includes(search)
            );
        }
        list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        const container = document.getElementById('bookList');
        const empty = document.getElementById('bookEmpty');
        if (!list.length) {
            if (container) container.innerHTML = '';
            if (empty) empty.style.display = '';
            return;
        }
        if (empty) empty.style.display = 'none';
        if (container) {
            container.innerHTML = list.map(b => {
                const remaining = Utils.parseNumber(b.amount) - Utils.parseNumber(b.settleFactor) - Utils.parseNumber(b.settleBojek) - Utils.parseNumber(b.settleReturn);
                return `<div class="item-card">
                    <div class="item-card-header">
                        <div class="item-card-title">${Utils.escapeHtml(b.recipient || '—')}</div>
                        <div class="item-card-amount neg">${Utils.formatNumber(b.amount)}</div>
                    </div>
                    <div class="item-card-meta">
                        <span><i class="fas fa-calendar"></i> ${Utils.formatDate(b.date)}</span>
                        <span><i class="fas fa-university"></i> ${Utils.toPersianNumber(b.from || '')}</span>
                        ${b.reason ? `<span>${Utils.escapeHtml(b.reason)}</span>` : ''}
                        <span class="badge ${b.settled ? 'badge-settled' : 'badge-pending'}">${b.settled ? 'تسویه شده' : 'مانده: ' + Utils.formatNumber(remaining)}</span>
                    </div>
                    <div class="item-card-actions">
                        ${!b.settled ? `<button class="btn-settle" onclick="App.openSettle('${b.id}')"><i class="fas fa-check-double"></i> تسویه</button>` : ''}
                        <button class="btn-delete" onclick="App.deleteItem('book','${b.id}')"><i class="fas fa-trash"></i> حذف</button>
                    </div>
                </div>`;
            }).join('');
        }
    }

    function renderArchive() {
        const search = (document.getElementById('searchArchive')?.value || '').trim().toLowerCase();
        let list = DataStore.archive || [];
        if (search) {
            list = list.filter(a => {
                const acc = a.account || {};
                return (acc.number || '').includes(search) || (acc.owner || '').toLowerCase().includes(search) || (acc.bank || '').toLowerCase().includes(search);
            });
        }
        const container = document.getElementById('archiveList');
        const empty = document.getElementById('archiveEmpty');
        if (!list.length) {
            if (container) container.innerHTML = '';
            if (empty) empty.style.display = '';
            return;
        }
        if (empty) empty.style.display = 'none';
        if (container) {
            container.innerHTML = list.map(a => {
                const acc = a.account || {};
                return `<div class="item-card">
                    <div class="item-card-header">
                        <div class="item-card-title">${Utils.escapeHtml(acc.bank || '')} — ${Utils.toPersianNumber(acc.number || '')}</div>
                    </div>
                    <div class="item-card-meta">
                        ${acc.owner ? `<span>${Utils.escapeHtml(acc.owner)}</span>` : ''}
                        <span>حذف‌شده: ${Utils.formatDate(a.deletedAt || '')}</span>
                    </div>
                    <div class="item-card-actions">
                        <button class="btn-edit" onclick="App.restoreFromArchive('${a.id}')"><i class="fas fa-undo"></i> بازگردانی</button>
                        <button class="btn-delete" onclick="App.deleteFromArchive('${a.id}')"><i class="fas fa-trash"></i> حذف دائم</button>
                    </div>
                </div>`;
            }).join('');
        }
    }

    // ==================== MODALS ====================
    function openQuickAdd() {
        const el = document.getElementById('quickAddOverlay');
        if (el) {
            el.style.display = 'flex';
            const first = el.querySelector('.quick-add-item');
            if (first) setTimeout(() => first.focus(), 50);
        }
    }
    function closeQuickAdd() {
        const el = document.getElementById('quickAddOverlay');
        if (el) el.style.display = 'none';
    }

    function focusGlobalSearch() {
        const inp = document.getElementById('globalSearchInput');
        if (inp) {
            inp.focus();
            runGlobalSearch(inp.value || '');
        }
    }
    function runGlobalSearch(q) {
        q = (q || '').trim().toLowerCase();
        const box = document.getElementById('globalSearchResults');
        const empty = document.getElementById('globalSearchEmpty');
        if (!box) return;
        if (!q) {
            box.innerHTML = '<p class="summary-empty">عبارتی برای جستجو وارد کنید</p>';
            if (empty) empty.style.display = 'none';
            return;
        }
        const hits = [];
        DataStore.accounts.forEach(a => {
            const blob = [a.bank, a.owner, a.number, a.card, a.desc].join(' ').toLowerCase();
            if (blob.includes(q) || Utils.toPersianNumber(a.card || '').includes(q) || Utils.toPersianNumber(a.number || '').includes(q)) {
                hits.push({ kind: 'حساب', title: a.bank || a.owner || a.number, meta: formatAccountLabel(a, 'select'), go: function() { navigate('accounts'); } });
            }
        });
        DataStore.deposits.forEach(d => {
            const blob = [d.sender, d.desc, d.account, d.method, String(d.amount)].join(' ').toLowerCase();
            if (blob.includes(q) || Utils.toPersianNumber(d.amount).includes(q)) {
                hits.push({ kind: 'واریزی', title: d.sender || 'واریزی', meta: Utils.formatNumber(d.amount) + ' · ' + Utils.formatDate(d.date), go: function() { navigate('transactions'); setTxFilter('deposit'); } });
            }
        });
        DataStore.transactions.forEach(t => {
            const blob = [t.desc, t.category, t.account, t.method, String(t.amount)].join(' ').toLowerCase();
            if (blob.includes(q) || Utils.toPersianNumber(t.amount).includes(q)) {
                hits.push({ kind: 'هزینه', title: t.desc || t.category || 'هزینه', meta: Utils.formatNumber(t.amount) + ' · ' + Utils.formatDate(t.date), go: function() { navigate('transactions'); setTxFilter('transaction'); } });
            }
        });
        DataStore.bookEntries.forEach(b => {
            const blob = [b.recipient, b.reason, b.from, String(b.amount)].join(' ').toLowerCase();
            if (blob.includes(q) || Utils.toPersianNumber(b.amount).includes(q)) {
                hits.push({ kind: 'دفتر', title: b.recipient || 'دفتر حساب', meta: Utils.formatNumber(b.amount) + ' · ' + Utils.formatDate(b.date), go: function() { navigate('book'); } });
            }
        });
        if (!hits.length) {
            box.innerHTML = '';
            if (empty) empty.style.display = 'block';
            return;
        }
        if (empty) empty.style.display = 'none';
        box.innerHTML = hits.slice(0, 50).map(function(h, i) {
            return '<div class="search-hit" role="listitem" tabindex="0" data-idx="' + i + '">' +
                '<div class="search-hit-type">' + Utils.escapeHtml(h.kind) + '</div>' +
                '<div class="search-hit-title">' + Utils.escapeHtml(h.title) + '</div>' +
                '<div class="search-hit-meta">' + h.meta + '</div></div>';
        }).join('');
        box.querySelectorAll('.search-hit').forEach(function(el, i) {
            const go = hits[i].go;
            el.addEventListener('click', go);
            el.addEventListener('keydown', function(e) {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
            });
        });
    }

    function exportSyncPackage() {
        backupData();
        Utils.showToast('فایل همگام‌سازی آماده شد — در دستگاه دیگر بازیابی کنید');
    }
    function importSyncPackage() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'application/json,.json';
        input.onchange = async function(e) {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            try {
                const text = await file.text();
                const data = JSON.parse(text);
                if (!data || (!data.accounts && !data.deposits)) {
                    Utils.showToast('فایل نامعتبر است', 'error');
                    return;
                }
                if (!confirm('داده فعلی با این فایل جایگزین شود؟')) return;
                DataStore.accounts = data.accounts || [];
                DataStore.deposits = data.deposits || [];
                DataStore.transactions = data.transactions || [];
                DataStore.bookEntries = data.bookEntries || [];
                if (data.categories) DataStore.categories = data.categories;
                DataStore.archive = data.archive || [];
                DataStore.normalizeData();
                DataStore.updateBalances(false);
                await DataStore.save();
                localStorage.setItem('lastSyncAt', new Date().toISOString());
                Utils.showToast('همگام‌سازی انجام شد');
                navigate(currentPage || 'home');
            } catch (err) {
                console.error(err);
                Utils.showToast('خطا در خواندن فایل', 'error');
            }
        };
        input.click();
    }

    function openAddModal(type, editId) {
        closeQuickAdd();
        modalType = type;
        EditState.type = type;
        EditState.id = editId || null;
        const titles = { account: editId ? 'ویرایش حساب' : 'حساب جدید', deposit: editId ? 'ویرایش واریزی' : 'ثبت واریزی', transaction: editId ? 'ویرایش هزینه' : 'ثبت هزینه', book: editId ? 'ویرایش دفتر حساب' : 'ثبت دفتر حساب' };
        document.getElementById('modalTitle').textContent = titles[type] || 'ثبت';
        const body = document.getElementById('modalBody');
        let html = '';

        if (type === 'account') {
            const a = editId ? DataStore.accounts.find(x => x.id === editId) : null;
            html = `
                <div class="form-group"><label>شماره حساب</label><input type="text" id="f_accNumber" class="account-number-input" value="${a?.number ? Utils.toPersianNumber(String(a.number).replace(/\D/g, '')) : ''}" placeholder="فقط ارقام بدون جداکننده" dir="ltr" style="text-align:left;" inputmode="numeric" autocomplete="off" /></div>
                <div class="form-group"><label>شماره کارت</label><input type="text" id="f_accCard" class="card-input" value="${a?.card ? formatCardDisplay(a.card) : ''}" placeholder="۱۶ رقم" dir="ltr" style="text-align:left;" maxlength="19" /></div>
                <div id="bankDetectBox" class="bank-detect-row" style="display:none;"></div>
                <div class="form-group"><label>نام بانک</label><input type="text" id="f_accBank" value="${Utils.escapeHtml(a?.bank || '')}" placeholder="خودکار از کارت تشخیص داده می‌شود" /></div>
                <div class="form-group"><label>صاحب حساب</label><input type="text" id="f_accOwner" value="${Utils.escapeHtml(a?.owner || '')}" placeholder="نام صاحب" /></div>
                <div class="form-group"><label>موجودی اولیه</label><input type="text" id="f_accBalance" class="number-input" value="${Utils.formatNumber(a?.initialBalance || 0)}" /></div>
                <div class="form-group"><label>توضیحات</label><input type="text" id="f_accDesc" value="${Utils.escapeHtml(a?.desc || '')}" placeholder="اختیاری" /></div>
            `;
        } else if (type === 'deposit') {
            const d = editId ? DataStore.deposits.find(x => x.id === editId) : null;
            const existingReceipts = Array.isArray(d?.receipts) ? d.receipts : [];
            html = `
                <div class="form-group"><label>تاریخ</label>${buildDateSelectHTML('f_dep')}</div>
                <div class="form-group"><label>واریز کننده</label><input type="text" id="f_depSender" value="${Utils.escapeHtml(d?.sender || '')}" placeholder="نام" /></div>
                <div class="form-group"><label>مبلغ</label><input type="text" id="f_depAmount" class="number-input" value="${Utils.formatNumber(d?.amount || 0)}" /></div>
                <div class="form-group"><label>روش</label><select id="f_depMethod"><option>کارت به کارت</option><option>واریز به حساب</option><option>دستی</option></select></div>
                <div class="form-group"><label>حساب مقصد</label><select id="f_depAccount">${getAccountOptions(d?.account)}</select></div>
                <div class="form-group"><label>توضیحات</label><input type="text" id="f_depDesc" value="${Utils.escapeHtml(d?.desc || '')}" placeholder="اختیاری" /></div>
                ${buildReceiptsFormHTML(existingReceipts)}
            `;
        } else if (type === 'transaction') {
            const t = editId ? DataStore.transactions.find(x => x.id === editId) : null;
            const existingReceipts = Array.isArray(t?.receipts) ? t.receipts : [];
            html = `
                <div class="form-group"><label>تاریخ</label>${buildDateSelectHTML('f_trans')}</div>
                <div class="form-group"><label>مبلغ</label><input type="text" id="f_transAmount" class="number-input" value="${Utils.formatNumber(t?.amount || 0)}" /></div>
                <div class="form-group"><label>حساب مبدأ</label><select id="f_transAccount">${getAccountOptions(t?.account)}</select></div>
                <div class="form-group"><label>شرح</label><input type="text" id="f_transDesc" value="${Utils.escapeHtml(t?.desc || '')}" placeholder="مثال: خرید" /></div>
                <div class="form-group"><label>ذینفع</label><input type="text" id="f_transBeneficiary" value="${Utils.escapeHtml(t?.beneficiary || '')}" placeholder="نام شخص یا فروشگاه" /></div>
                <div class="form-group"><label>دسته‌بندی</label>
                    <div class="cat-row">
                        <select id="f_transCategory">${getCategoryOptions(t?.category)}</select>
                        <input type="text" id="f_newCategory" placeholder="دسته جدید" />
                        <button class="btn-xs" onclick="App.addCategoryFromModal()" title="افزودن"><i class="fas fa-plus"></i></button>
                    </div>
                </div>
                <div class="form-group"><label>روش پرداخت</label><select id="f_transMethod"><option>کارت خوان</option><option>کارت به کارت</option><option>واریز به حساب</option><option>نقدی</option><option>اینترنتی</option></select></div>
                <div class="form-group"><label>یادداشت</label><input type="text" id="f_transNote" value="${Utils.escapeHtml(t?.note || '')}" placeholder="اختیاری" /></div>
                ${buildReceiptsFormHTML(existingReceipts)}
            `;
        } else if (type === 'book') {
            const b = editId ? DataStore.bookEntries.find(x => x.id === editId) : null;
            html = `
                <div class="form-group"><label>تاریخ</label>${buildDateSelectHTML('f_book')}</div>
                <div class="form-group"><label>از حساب</label><select id="f_bookFrom">${getAccountOptions(b?.from)}</select></div>
                <div class="form-group"><label>دریافت کننده</label><input type="text" id="f_bookRecipient" value="${Utils.escapeHtml(b?.recipient || '')}" placeholder="نام" /></div>
                <div class="form-group"><label>شماره کارت</label><input type="text" id="f_bookCard" value="${Utils.escapeHtml(b?.card || '')}" placeholder="اختیاری" /></div>
                <div class="form-group"><label>بابت</label><input type="text" id="f_bookReason" value="${Utils.escapeHtml(b?.reason || '')}" placeholder="مثلاً خرید" /></div>
                <div class="form-group"><label>مبلغ</label><input type="text" id="f_bookAmount" class="number-input" value="${Utils.formatNumber(b?.amount || 0)}" /></div>
            `;
        }
        body.innerHTML = html;
        // populate dates
        populateDateSelects(body);
        if (type === 'deposit') setDateToSelects('f_dep', editId ? DataStore.deposits.find(x => x.id === editId)?.date : Utils.getToday());
        if (type === 'transaction') {
            setDateToSelects('f_trans', editId ? DataStore.transactions.find(x => x.id === editId)?.date : Utils.getToday());
            const t = editId ? DataStore.transactions.find(x => x.id === editId) : null;
            if (t?.method) document.getElementById('f_transMethod').value = t.method;
        }
        if (type === 'book') setDateToSelects('f_book', editId ? DataStore.bookEntries.find(x => x.id === editId)?.date : Utils.getToday());
        if (type === 'deposit' && editId) {
            const d = DataStore.deposits.find(x => x.id === editId);
            if (d?.method) document.getElementById('f_depMethod').value = d.method;
        }
        // bind number/card inputs
        body.querySelectorAll('.number-input').forEach(el => el.addEventListener('input', formatNumberInput));
        body.querySelectorAll('.account-number-input').forEach(el => el.addEventListener('input', formatAccountNumberInput));
        body.querySelectorAll('.card-input').forEach(el => {
            el.addEventListener('input', formatCardInput);
            // تشخیص اولیه بانک
            const digits = Utils.toEnglishDigits(el.value || '').replace(/\D/g, '');
            if (digits.length >= 6) updateBankDetectUI(digits);
        });
        initReceiptsForm(body);
        document.getElementById('formModal').style.display = 'flex';
    }

    function closeModal() {
        document.getElementById('formModal').style.display = 'none';
        modalType = null;
        EditState.type = null;
        EditState.id = null;
        formReceipts = [];
    }

    function submitModal() {
        if (modalType === 'account') saveAccount();
        else if (modalType === 'deposit') saveDeposit();
        else if (modalType === 'transaction') saveTransaction();
        else if (modalType === 'book') saveBook();
    }

    function saveAccount() {
        const number = Utils.toEnglishDigits(document.getElementById('f_accNumber')?.value || '').replace(/\D/g, '').trim();
        if (!number) { Utils.showToast('شماره حساب الزامی است', 'error'); return; }
        const card = Utils.toEnglishDigits(document.getElementById('f_accCard')?.value || '').replace(/\D/g, '');
        const bank = document.getElementById('f_accBank')?.value?.trim() || '';
        const owner = document.getElementById('f_accOwner')?.value?.trim() || '';
        const balance = Utils.parseNumber(document.getElementById('f_accBalance')?.value);
        const desc = document.getElementById('f_accDesc')?.value?.trim() || '';
        if (EditState.id) {
            const idx = DataStore.accounts.findIndex(a => a.id === EditState.id);
            if (idx >= 0) {
                // if number changed and conflict
                if (number !== DataStore.accounts[idx].number && DataStore.hasAccount(number)) {
                    Utils.showToast('این شماره حساب قبلاً ثبت شده', 'error'); return;
                }
                DataStore.accounts[idx] = { ...DataStore.accounts[idx], number, card, bank, owner, initialBalance: balance, desc };
            }
        } else {
            if (DataStore.hasAccount(number)) { Utils.showToast('این شماره حساب قبلاً ثبت شده', 'error'); return; }
            DataStore.accounts.push({ id: DataStore.makeId('acc'), number, card, bank, owner, initialBalance: balance, balance, desc });
        }
        DataStore.updateBalances();
        closeModal();
        Utils.showToast(EditState.id ? 'حساب ویرایش شد' : 'حساب اضافه شد');
        refreshPage(currentPage);
        if (currentPage !== 'accounts') renderAccounts();
    }

    // ---------- Receipts (رسیدها) ----------
    let formReceipts = []; // temporary list while modal is open

    function buildReceiptsFormHTML(existing) {
        formReceipts = Array.isArray(existing) ? existing.map(r => ({ ...r })) : [];
        return `
            <div class="form-group receipts-form">
                <label>رسید / مستندات <span class="hint-text">(عکس یا PDF)</span></label>
                <div class="receipt-upload-row">
                    <label class="btn btn-outline btn-sm receipt-pick-btn" for="f_receiptFiles">
                        <i class="fas fa-paperclip"></i> انتخاب فایل
                    </label>
                    <input type="file" id="f_receiptFiles" accept="image/*,application/pdf" multiple style="display:none;" />
                </div>
                <div id="receiptPreviewList" class="receipt-preview-list"></div>
            </div>
        `;
    }

    function initReceiptsForm(body) {
        const input = body.querySelector('#f_receiptFiles');
        if (input) {
            input.addEventListener('change', async function() {
                const files = Array.from(this.files || []);
                this.value = '';
                for (const file of files) {
                    if (!file.type.startsWith('image/') && file.type !== 'application/pdf') {
                        Utils.showToast('فقط عکس یا PDF مجاز است', 'warning');
                        continue;
                    }
                    // حداکثر حدود ۸ مگابایت برای جلوگیری از پر شدن حافظه
                    if (file.size > 8 * 1024 * 1024) {
                        Utils.showToast('حجم فایل بیش از ۸ مگابایت است', 'error');
                        continue;
                    }
                    try {
                        const receipt = await fileToReceipt(file);
                        formReceipts.push(receipt);
                    } catch (err) {
                        console.warn(err);
                        Utils.showToast('خطا در خواندن فایل', 'error');
                    }
                }
                renderReceiptPreviewList();
            });
        }
        renderReceiptPreviewList();
    }

    function fileToReceipt(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
                let data = reader.result;
                // برای تصاویر با کیفیت بالا نگه داشته می‌شود (dataURL خام)
                resolve({
                    id: DataStore.makeId('rcp'),
                    name: file.name || ('receipt_' + Date.now()),
                    mime: file.type || 'application/octet-stream',
                    data,
                    size: file.size || 0
                });
            };
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
        });
    }

    function renderReceiptPreviewList() {
        const box = document.getElementById('receiptPreviewList');
        if (!box) return;
        if (!formReceipts.length) {
            box.innerHTML = '<div class="receipt-empty-hint">فایلی انتخاب نشده</div>';
            return;
        }
        box.innerHTML = formReceipts.map((r, idx) => {
            const isImg = (r.mime || '').startsWith('image/');
            const icon = isImg ? 'fa-image' : 'fa-file-pdf';
            const sizeKb = r.size ? Math.round(r.size / 1024) : 0;
            return `<div class="receipt-preview-item">
                <div class="rpi-icon"><i class="fas ${icon}"></i></div>
                <div class="rpi-info">
                    <div class="rpi-name">${Utils.escapeHtml(r.name)}</div>
                    <div class="rpi-meta">${isImg ? 'عکس' : 'PDF'}${sizeKb ? ' · ' + Utils.toPersianNumber(sizeKb) + ' KB' : ''}</div>
                </div>
                <button type="button" class="rpi-remove" onclick="App.removeFormReceipt(${idx})" title="حذف"><i class="fas fa-times"></i></button>
            </div>`;
        }).join('');
    }

    function removeFormReceipt(idx) {
        formReceipts.splice(idx, 1);
        renderReceiptPreviewList();
    }

    function getFormReceiptsSnapshot() {
        return formReceipts.map(r => ({ ...r }));
    }

    function showReceipts(type, id) {
        let item = null;
        if (type === 'deposit') item = DataStore.deposits.find(d => d.id === id);
        else if (type === 'transaction') item = DataStore.transactions.find(t => t.id === id);
        const receipts = Array.isArray(item?.receipts) ? item.receipts : [];
        let overlay = document.getElementById('receiptsModal');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'receiptsModal';
            overlay.className = 'modal-overlay';
            overlay.style.display = 'none';
            overlay.onclick = function(e) { if (e.target === overlay) closeReceiptsModal(); };
            overlay.innerHTML = `
                <div class="modal-sheet receipts-sheet">
                    <div class="modal-handle"></div>
                    <div class="modal-header">
                        <h3>رسیدها و مستندات</h3>
                        <button type="button" class="modal-close" onclick="App.closeReceiptsModal()" aria-label="بستن"><i class="fas fa-times"></i></button>
                    </div>
                    <div class="modal-body" id="receiptsModalBody"></div>
                </div>`;
            document.body.appendChild(overlay);
        }
        const body = document.getElementById('receiptsModalBody');
        if (!receipts.length) {
            body.innerHTML = '<div class="empty-state"><i class="fas fa-receipt"></i><p>رسیدی ثبت نشده است</p><p class="hint-text">از طریق ویرایش تراکنش می‌توانید فایل اضافه کنید</p></div>';
        } else {
            body.innerHTML = receipts.map((r, i) => {
                const isImg = (r.mime || '').startsWith('image/');
                const preview = isImg
                    ? `<img class="receipt-view-img" src="${r.data}" alt="${Utils.escapeHtml(r.name)}" loading="lazy" />`
                    : `<div class="receipt-pdf-box"><i class="fas fa-file-pdf"></i><span>${Utils.escapeHtml(r.name)}</span></div>`;
                return `<div class="receipt-view-card">
                    ${preview}
                    <div class="receipt-view-actions">
                        <button class="btn btn-primary btn-sm" onclick="App.downloadReceipt('${type}','${id}',${i})"><i class="fas fa-download"></i> دانلود</button>
                        ${isImg ? `<button class="btn btn-outline btn-sm" onclick="App.openReceiptFull('${type}','${id}',${i})"><i class="fas fa-expand"></i> تمام‌صفحه</button>` : ''}
                    </div>
                </div>`;
            }).join('');
        }
        overlay.style.display = 'flex';
    }

    function closeReceiptsModal() {
        const overlay = document.getElementById('receiptsModal');
        if (overlay) overlay.style.display = 'none';
    }

    function downloadReceipt(type, id, index) {
        let item = null;
        if (type === 'deposit') item = DataStore.deposits.find(d => d.id === id);
        else if (type === 'transaction') item = DataStore.transactions.find(t => t.id === id);
        const r = item?.receipts?.[index];
        if (!r || !r.data) { Utils.showToast('فایل یافت نشد', 'error'); return; }
        try {
            const a = document.createElement('a');
            a.href = r.data;
            a.download = r.name || ('receipt_' + (index + 1));
            document.body.appendChild(a);
            a.click();
            a.remove();
            Utils.showToast('دانلود شروع شد');
        } catch (e) {
            // fallback: open in new tab
            window.open(r.data, '_blank');
        }
    }

    function openReceiptFull(type, id, index) {
        let item = null;
        if (type === 'deposit') item = DataStore.deposits.find(d => d.id === id);
        else if (type === 'transaction') item = DataStore.transactions.find(t => t.id === id);
        const r = item?.receipts?.[index];
        if (!r || !r.data) return;
        window.open(r.data, '_blank');
    }

    function saveDeposit() {
        const amount = Utils.parseNumber(document.getElementById('f_depAmount')?.value);
        if (amount <= 0) { Utils.showToast('مبلغ باید بیشتر از صفر باشد', 'error'); return; }
        const account = document.getElementById('f_depAccount')?.value;
        if (!account) { Utils.showToast('حساب را انتخاب کنید', 'error'); return; }
        const date = getDateFromSelects('f_dep') || Utils.getToday();
        const sender = document.getElementById('f_depSender')?.value?.trim() || '';
        const method = document.getElementById('f_depMethod')?.value || '';
        const desc = document.getElementById('f_depDesc')?.value?.trim() || '';
        const receipts = getFormReceiptsSnapshot();
        if (EditState.id) {
            const idx = DataStore.deposits.findIndex(d => d.id === EditState.id);
            if (idx >= 0) DataStore.deposits[idx] = { ...DataStore.deposits[idx], date, sender, amount, method, account, desc, receipts, createdAt: DataStore.deposits[idx].createdAt || new Date().toISOString() };
        } else {
            const nextDepSeq = (DataStore.deposits.reduce((m, x) => Math.max(m, Number(x.seq) || 0), 0) || 0) + 1;
            DataStore.deposits.push({ id: DataStore.makeId('dep'), date, sender, amount, method, account, desc, receipts, createdAt: new Date().toISOString(), seq: nextDepSeq });
        }
        DataStore.updateBalances();
        closeModal();
        formReceipts = [];
        Utils.showToast(EditState.id ? 'واریزی ویرایش شد' : 'واریزی ثبت شد');
        refreshPage(currentPage);
    }

    function saveTransaction() {
        const amount = Utils.parseNumber(document.getElementById('f_transAmount')?.value);
        if (amount <= 0) { Utils.showToast('مبلغ باید بیشتر از صفر باشد', 'error'); return; }
        const account = document.getElementById('f_transAccount')?.value;
        if (!account) { Utils.showToast('حساب را انتخاب کنید', 'error'); return; }
        const date = getDateFromSelects('f_trans') || Utils.getToday();
        const desc = document.getElementById('f_transDesc')?.value?.trim() || '';
        const beneficiary = document.getElementById('f_transBeneficiary')?.value?.trim() || '';
        const category = document.getElementById('f_transCategory')?.value || 'سایر';
        const method = document.getElementById('f_transMethod')?.value || '';
        const note = document.getElementById('f_transNote')?.value?.trim() || '';
        const receipts = getFormReceiptsSnapshot();
        if (EditState.id) {
            const idx = DataStore.transactions.findIndex(t => t.id === EditState.id);
            if (idx >= 0) DataStore.transactions[idx] = { ...DataStore.transactions[idx], date, amount, account, desc, beneficiary, category, method, note, receipts, createdAt: DataStore.transactions[idx].createdAt || new Date().toISOString() };
        } else {
            const nextTxSeq = (DataStore.transactions.reduce((m, x) => Math.max(m, Number(x.seq) || 0), 0) || 0) + 1;
            DataStore.transactions.push({ id: DataStore.makeId('txn'), date, amount, account, desc, beneficiary, category, method, note, receipts, createdAt: new Date().toISOString(), seq: nextTxSeq });
        }
        DataStore.updateBalances();
        closeModal();
        formReceipts = [];
        Utils.showToast(EditState.id ? 'هزینه ویرایش شد' : 'هزینه ثبت شد');
        refreshPage(currentPage);
    }

    function saveBook() {
        const amount = Utils.parseNumber(document.getElementById('f_bookAmount')?.value);
        if (amount <= 0) { Utils.showToast('مبلغ باید بیشتر از صفر باشد', 'error'); return; }
        const from = document.getElementById('f_bookFrom')?.value;
        if (!from) { Utils.showToast('حساب مبدأ را انتخاب کنید', 'error'); return; }
        const date = getDateFromSelects('f_book') || Utils.getToday();
        const recipient = document.getElementById('f_bookRecipient')?.value?.trim() || '';
        const card = document.getElementById('f_bookCard')?.value?.trim() || '';
        const reason = document.getElementById('f_bookReason')?.value?.trim() || '';
        if (EditState.id) {
            const idx = DataStore.bookEntries.findIndex(b => b.id === EditState.id);
            if (idx >= 0) DataStore.bookEntries[idx] = { ...DataStore.bookEntries[idx], date, from, recipient, card, reason, amount };
        } else {
            DataStore.bookEntries.push({ id: DataStore.makeId('book'), date, from, recipient, card, reason, amount, settled: false, settleFactor: 0, settleBojek: 0, settleReturn: 0 });
        }
        DataStore.updateBalances();
        closeModal();
        Utils.showToast(EditState.id ? 'ثبت ویرایش شد' : 'ثبت شد');
        refreshPage(currentPage);
    }

    function addCategoryFromModal() {
        const input = document.getElementById('f_newCategory');
        const name = input?.value?.trim();
        if (!name) return;
        if (!DataStore.categories.includes(name)) {
            DataStore.categories.push(name);
            DataStore.save();
        }
        const sel = document.getElementById('f_transCategory');
        if (sel) {
            sel.innerHTML = getCategoryOptions(name);
            sel.value = name;
        }
        if (input) input.value = '';
        Utils.showToast('دسته اضافه شد');
    }

    function editItem(type, id) {
        openAddModal(type, id);
    }

    function deleteItem(type, id) {
        if (!confirm('آیا مطمئن هستید؟')) return;
        if (type === 'account') {
            const a = DataStore.accounts.find(x => x.id === id);
            if (a) {
                // archive
                const deps = DataStore.deposits.filter(d => d.account === a.number);
                const txns = DataStore.transactions.filter(t => t.account === a.number);
                const books = DataStore.bookEntries.filter(b => b.from === a.number);
                DataStore.archive.push({
                    id: DataStore.makeId('arch'),
                    account: { ...a },
                    deposits: deps, transactions: txns, bookEntries: books,
                    deletedAt: Utils.getToday()
                });
                DataStore.deposits = DataStore.deposits.filter(d => d.account !== a.number);
                DataStore.transactions = DataStore.transactions.filter(t => t.account !== a.number);
                DataStore.bookEntries = DataStore.bookEntries.filter(b => b.from !== a.number);
                DataStore.accounts = DataStore.accounts.filter(x => x.id !== id);
            }
        } else if (type === 'deposit') {
            DataStore.deposits = DataStore.deposits.filter(d => d.id !== id);
        } else if (type === 'transaction') {
            DataStore.transactions = DataStore.transactions.filter(t => t.id !== id);
        } else if (type === 'book') {
            DataStore.bookEntries = DataStore.bookEntries.filter(b => b.id !== id);
        }
        DataStore.updateBalances();
        Utils.showToast('حذف شد');
        refreshPage(currentPage);
    }

    // ---------- Settle ----------
    function openSettle(id) {
        const b = DataStore.bookEntries.find(x => x.id === id);
        if (!b) return;
        EditState.settleId = id;
        document.getElementById('settleFromAccount').value = Utils.toPersianNumber(b.from || '');
        document.getElementById('settleTotalDebt').value = Utils.formatNumber(b.amount);
        document.getElementById('settleFactor').value = Utils.formatNumber(b.settleFactor || 0);
        document.getElementById('settleBojek').value = Utils.formatNumber(b.settleBojek || 0);
        document.getElementById('settleReturn').value = Utils.formatNumber(b.settleReturn || 0);
        updateSettleSummary();
        document.getElementById('settleModal').style.display = 'flex';
        document.getElementById('settleFactor').addEventListener('input', formatNumberInput);
        document.getElementById('settleBojek').addEventListener('input', formatNumberInput);
        document.getElementById('settleReturn').addEventListener('input', formatNumberInput);
    }
    function closeSettleModal() {
        document.getElementById('settleModal').style.display = 'none';
        EditState.settleId = null;
    }
    function updateSettleSummary() {
        const factor = Utils.parseNumber(document.getElementById('settleFactor')?.value);
        const bojek = Utils.parseNumber(document.getElementById('settleBojek')?.value);
        const ret = Utils.parseNumber(document.getElementById('settleReturn')?.value);
        const total = factor + bojek + ret;
        const debt = Utils.parseNumber(document.getElementById('settleTotalDebt')?.value);
        document.getElementById('settleSummary').textContent = 'مجموع: ' + Utils.formatNumber(total) + ' ریال';
        document.getElementById('settleRemaining').textContent = 'مانده: ' + Utils.formatNumber(debt - total) + ' ریال';
    }
    function confirmSettle() {
        const id = EditState.settleId;
        if (!id) return;
        const idx = DataStore.bookEntries.findIndex(b => b.id === id);
        if (idx < 0) return;
        DataStore.bookEntries[idx].settleFactor = Utils.parseNumber(document.getElementById('settleFactor')?.value);
        DataStore.bookEntries[idx].settleBojek = Utils.parseNumber(document.getElementById('settleBojek')?.value);
        DataStore.bookEntries[idx].settleReturn = Utils.parseNumber(document.getElementById('settleReturn')?.value);
        DataStore.bookEntries[idx].settled = true;
        DataStore.updateBalances();
        closeSettleModal();
        Utils.showToast('تسویه انجام شد');
        renderBook();
    }

    // ---------- Archive ----------
    function restoreFromArchive(archId) {
        const idx = DataStore.archive.findIndex(a => a.id === archId);
        if (idx < 0) return;
        const item = DataStore.archive[idx];
        if (item.account) {
            if (DataStore.hasAccount(item.account.number)) {
                Utils.showToast('حسابی با این شماره وجود دارد', 'error'); return;
            }
            DataStore.accounts.push(item.account);
            if (item.deposits) DataStore.deposits.push(...item.deposits);
            if (item.transactions) DataStore.transactions.push(...item.transactions);
            if (item.bookEntries) DataStore.bookEntries.push(...item.bookEntries);
        }
        DataStore.archive.splice(idx, 1);
        DataStore.updateBalances();
        Utils.showToast('بازگردانی شد');
        renderArchive();
    }
    function deleteFromArchive(archId) {
        if (!confirm('حذف دائم از بایگانی؟')) return;
        DataStore.archive = DataStore.archive.filter(a => a.id !== archId);
        DataStore.save();
        Utils.showToast('حذف شد');
        renderArchive();
    }
    function clearArchive() {
        if (!confirm('کل بایگانی پاک شود؟')) return;
        DataStore.archive = [];
        DataStore.save();
        Utils.showToast('بایگانی خالی شد');
        renderArchive();
    }
    function showArchive() { navigate('archive'); }

    // ---------- Report ----------
    function showReport() { navigate('report'); }
    function prepareReport() {
        const sel = document.getElementById('reportAccount');
        if (sel) {
            sel.innerHTML = '<option value="">همه حساب‌ها</option>' + DataStore.accounts.map(a =>
                `<option value="${Utils.escapeHtml(a.number)}">${formatAccountLabel(a, 'select')}</option>`
            ).join('');
        }
        const catSel = document.getElementById('reportCategory');
        if (catSel) {
            catSel.innerHTML = '<option value="">همه</option>' + DataStore.categories.map(c =>
                `<option value="${Utils.escapeHtml(c)}">${Utils.escapeHtml(c)}</option>`
            ).join('');
        }
        const reportPage = document.getElementById('page-report');
        if (reportPage) populateDateSelects(reportPage);
        setDateToSelects('reportFrom', null);
        setDateToSelects('reportTo', null);
    }
    function generateAdvancedReport() {
        const account = document.getElementById('reportAccount')?.value || '';
        const type = document.getElementById('reportType')?.value || '';
        const category = document.getElementById('reportCategory')?.value || '';
        const method = document.getElementById('reportMethod')?.value || '';
        const fromDate = getDateFromSelects('reportFrom');
        const toDate = getDateFromSelects('reportTo');
        let items = [];
        if (!type || type === 'deposit') {
            DataStore.deposits.forEach(d => {
                if (account && d.account !== account) return;
                if (method && d.method !== method) return;
                if (fromDate && d.date < fromDate) return;
                if (toDate && d.date > toDate) return;
                items.push({ date: d.date, type: 'واریزی', desc: d.sender || '', beneficiary: '', account: d.account, amount: d.amount, method: d.method || '', category: '', note: d.desc || '' });
            });
        }
        if (!type || type === 'transaction') {
            DataStore.transactions.forEach(t => {
                if (account && t.account !== account) return;
                if (category && (t.category || '') !== category) return;
                if (method && t.method !== method) return;
                if (fromDate && t.date < fromDate) return;
                if (toDate && t.date > toDate) return;
                items.push({ date: t.date, type: 'هزینه', desc: t.desc || '', beneficiary: t.beneficiary || '', account: t.account, amount: t.amount, method: t.method || '', category: t.category || '', note: t.note || '' });
            });
        }
        if (!type || type === 'book') {
            DataStore.bookEntries.forEach(b => {
                if (account && b.from !== account) return;
                if (fromDate && b.date < fromDate) return;
                if (toDate && b.date > toDate) return;
                const rem = Utils.parseNumber(b.amount) - Utils.parseNumber(b.settleFactor) - Utils.parseNumber(b.settleBojek) - Utils.parseNumber(b.settleReturn);
                items.push({ date: b.date, type: 'دفتر', desc: b.recipient || '', beneficiary: b.recipient || '', account: b.from, amount: b.amount, method: '', category: '', note: b.reason || '', settled: b.settled ? 'تسویه' : 'مانده ' + Utils.formatNumber(rem) });
            });
        }
        items.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
        const totalIn = items.filter(i => i.type === 'واریزی').reduce((s, i) => s + Utils.parseNumber(i.amount), 0);
        const totalOut = items.filter(i => i.type === 'هزینه').reduce((s, i) => s + Utils.parseNumber(i.amount), 0);
        const totalBook = items.filter(i => i.type === 'دفتر').reduce((s, i) => s + Utils.parseNumber(i.amount), 0);
        const unit = moneyUnitLabel();
        const result = document.getElementById('reportResult');
        if (result) {
            const exportBtns = items.length ? `
                <div class="report-export-bar">
                    <button class="btn btn-success btn-sm" onclick="App.exportExcelReportAdvanced()"><i class="fas fa-file-excel"></i> اکسل</button>
                    <button class="btn btn-danger btn-sm" onclick="App.exportPDFReport()"><i class="fas fa-file-pdf"></i> PDF</button>
                    <button class="btn btn-outline btn-sm" onclick="App.exportCSVReportAdvanced()"><i class="fas fa-file-csv"></i> CSV</button>
                </div>` : '';
            result.innerHTML = `
                <div class="report-summary">
                    <div class="rs-row"><span>تعداد رکورد</span><strong>${Utils.toPersianNumber(items.length)}</strong></div>
                    <div class="rs-row"><span>جمع واریزی</span><strong style="color:var(--income)">${formatMoney(totalIn)} ${unit}</strong></div>
                    <div class="rs-row"><span>جمع هزینه</span><strong style="color:var(--expense)">${formatMoney(totalOut)} ${unit}</strong></div>
                    <div class="rs-row"><span>جمع دفتر</span><strong style="color:var(--info)">${formatMoney(totalBook)} ${unit}</strong></div>
                    <div class="rs-row"><span>تراز (واریزی−هزینه)</span><strong>${formatMoney(totalIn - totalOut)} ${unit}</strong></div>
                </div>
                ${exportBtns}
                <div class="cards-list" style="margin-top:12px;">
                    ${items.map(i => `<div class="item-card" style="padding:10px;">
                        <div class="item-card-header">
                            <div class="item-card-title" style="font-size:13px;">${Utils.escapeHtml(i.desc || i.type)}</div>
                            <div class="item-card-amount ${i.type === 'واریزی' ? 'pos' : 'neg'}" style="font-size:13px;">${formatMoney(i.amount)}</div>
                        </div>
                        <div class="item-card-meta">
                            <span>${Utils.formatDate(i.date)}</span>
                            <span>${Utils.toPersianNumber(i.account)}</span>
                            <span>${Utils.escapeHtml(i.type)}</span>
                            ${i.category ? `<span>${Utils.escapeHtml(i.category)}</span>` : ''}
                            ${i.method ? `<span>${Utils.escapeHtml(i.method)}</span>` : ''}
                            ${i.settled ? `<span>${Utils.escapeHtml(i.settled)}</span>` : ''}
                        </div>
                    </div>`).join('') || '<div style="text-align:center;color:var(--text-muted);padding:20px;">موردی یافت نشد</div>'}
                </div>
            `;
        }
        window._lastReportItems = items;
        window._lastReportMeta = { account, type, category, method, fromDate, toDate, totalIn, totalOut, totalBook };
    }

    // ---------- Export helpers ----------
    async function exportExcelReportAdvanced() {
        const items = window._lastReportItems || [];
        if (!items.length) { Utils.showToast('گزارشی برای خروجی نیست', 'warning'); return; }
        try {
            const meta = window._lastReportMeta || {};
            const wb = new ExcelJS.Workbook();
            const deposits = items.filter(i => i.type === 'واریزی');
            const expenses = items.filter(i => i.type === 'هزینه');
            const others = items.filter(i => i.type !== 'واریزی' && i.type !== 'هزینه');

            const headers = ['ردیف', 'تاریخ', 'شرح', 'ذینفع', 'دسته', 'حساب', 'روش', 'مبلغ', 'یادداشت'];

            function styleHeader(row) {
                row.eachCell(cell => {
                    cell.font = { name: 'Arial', bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
                    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF6366F1' } };
                    cell.alignment = { horizontal: 'center', vertical: 'middle' };
                    cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
                });
                row.height = 22;
            }
            function styleDataRow(row, amountCol) {
                row.eachCell((cell, col) => {
                    cell.font = { name: 'Arial', size: 10 };
                    cell.alignment = { horizontal: 'center', vertical: 'middle' };
                    cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
                    if (col === amountCol) cell.numFmt = '#,##0';
                });
            }
            function addSheet(name, list, headerColor, sumLabel, sumColor) {
                const ws = wb.addWorksheet(name, {
                    views: [{ rightToLeft: true }],
                    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.5, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 } }
                });
                ws.mergeCells('A1:I1');
                const titleCell = ws.getCell('A1');
                titleCell.value = name;
                titleCell.font = { name: 'Arial', size: 16, bold: true };
                titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
                ws.getRow(1).height = 28;

                ws.mergeCells('A2:I2');
                const metaText = [
                    meta.account ? 'حساب: ' + meta.account : 'همه حساب‌ها',
                    meta.fromDate ? 'از: ' + meta.fromDate : '',
                    meta.toDate ? 'تا: ' + meta.toDate : '',
                    'تاریخ تهیه: ' + Utils.getToday(),
                    'تعداد: ' + list.length
                ].filter(Boolean).join('  |  ');
                ws.getCell('A2').value = metaText;
                ws.getCell('A2').font = { name: 'Arial', size: 10 };
                ws.getCell('A2').alignment = { horizontal: 'center' };

                const headerRow = ws.addRow(headers);
                styleHeader(headerRow);
                headerRow.eachCell(cell => {
                    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: headerColor } };
                });

                list.forEach((i, idx) => {
                    const row = ws.addRow([
                        idx + 1,
                        i.date,
                        i.desc || '',
                        i.beneficiary || '',
                        i.category || '',
                        i.account || '',
                        i.method || '',
                        Utils.parseNumber(i.amount),
                        i.note || ''
                    ]);
                    styleDataRow(row, 8);
                });

                const total = list.reduce((s, i) => s + Utils.parseNumber(i.amount), 0);
                const sumRow = ws.addRow(['', '', '', '', '', '', sumLabel, total, '']);
                sumRow.getCell(7).font = { bold: true };
                sumRow.getCell(8).numFmt = '#,##0';
                sumRow.getCell(8).font = { bold: true, color: { argb: sumColor } };

                ws.columns = [
                    { width: 8 }, { width: 14 }, { width: 20 }, { width: 16 },
                    { width: 12 }, { width: 14 }, { width: 14 }, { width: 16 }, { width: 18 }
                ];
                return ws;
            }

            // همیشه شیت خلاصه
            const summary = wb.addWorksheet('خلاصه', {
                views: [{ rightToLeft: true }]
            });
            summary.mergeCells('A1:B1');
            summary.getCell('A1').value = 'خلاصه گزارش مالی';
            summary.getCell('A1').font = { name: 'Arial', size: 16, bold: true };
            summary.getCell('A1').alignment = { horizontal: 'center' };
            summary.getRow(1).height = 28;
            summary.addRow(['شرح', 'مقدار']);
            styleHeader(summary.getRow(2));
            const totalIn = deposits.reduce((s, i) => s + Utils.parseNumber(i.amount), 0);
            const totalOut = expenses.reduce((s, i) => s + Utils.parseNumber(i.amount), 0);
            const rows = [
                ['تعداد واریزی', deposits.length],
                ['جمع واریزی', totalIn],
                ['تعداد هزینه', expenses.length],
                ['جمع هزینه', totalOut],
                ['تراز (واریزی − هزینه)', totalIn - totalOut],
                ['تعداد کل رکورد', items.length]
            ];
            rows.forEach((r, idx) => {
                const row = summary.addRow(r);
                row.eachCell(c => {
                    c.font = { name: 'Arial', size: 11 };
                    c.alignment = { horizontal: 'center' };
                    c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
                });
                if (idx === 1) row.getCell(2).font = { name: 'Arial', bold: true, color: { argb: 'FF10B981' } };
                if (idx === 3) row.getCell(2).font = { name: 'Arial', bold: true, color: { argb: 'FFEF4444' } };
                if (idx === 1 || idx === 3 || idx === 4) row.getCell(2).numFmt = '#,##0';
            });
            summary.columns = [{ width: 28 }, { width: 18 }];

            if (deposits.length) {
                addSheet('واریزی‌ها', deposits, 'FF059669', 'جمع واریزی', 'FF10B981');
            }
            if (expenses.length) {
                addSheet('هزینه‌ها', expenses, 'FFE11D48', 'جمع هزینه', 'FFEF4444');
            }
            if (others.length) {
                addSheet('سایر', others, 'FF6366F1', 'جمع', 'FF6366F1');
            }

            const buf = await wb.xlsx.writeBuffer();
            saveAs(new Blob([buf]), getReportFileBase() + '.xlsx');
            Utils.showToast('اکسل با شیت‌های جدا دانلود شد');
        } catch (e) { console.error(e); Utils.showToast('خطا در ساخت اکسل', 'error'); }
    }

    function exportCSVReportAdvanced() {
        const items = window._lastReportItems || [];
        if (!items.length) { Utils.showToast('گزارشی برای خروجی نیست', 'warning'); return; }
        let csv = 'ردیف,تاریخ,نوع,شرح,ذینفع,دسته,حساب,روش,مبلغ\n';
        items.forEach((i, idx) => {
            csv += `"${idx+1}","${i.date}","${i.type}","${i.desc||''}","${i.beneficiary||''}","${i.category||''}","${i.account}","${i.method||''}","${i.amount}"\n`;
        });
        const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
        saveAs(blob, getReportFileBase() + '.csv');
        Utils.showToast('CSV دانلود شد');
    }
    function getReportFileBase() {
        const meta = window._lastReportMeta || {};
        const parts = [];
        if (meta.category) parts.push(meta.category);
        else if (meta.type === 'deposit') parts.push('واریزی');
        else if (meta.type === 'transaction') parts.push('هزینه');
        else if (meta.type === 'book') parts.push('دفتر');
        else parts.push('گزارش');
        if (meta.account) parts.push(String(meta.account));
        if (meta.method) parts.push(meta.method);
        // sanitize for filename
        let name = parts.join('-').replace(/[\\/:*?"<>|]/g, '').trim() || 'گزارش';
        name += '-' + Utils.getToday().replace(/\//g, '-');
        return name;
    }

    async function exportPDFReport() {
        const items = window._lastReportItems || [];
        if (!items.length) { Utils.showToast('گزارشی برای خروجی نیست', 'warning'); return; }
        try {
            const meta = window._lastReportMeta || {};
            const { jsPDF } = window.jspdf;
            const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
            const pageW = doc.internal.pageSize.getWidth();
            const pageH = doc.internal.pageSize.getHeight();
            const margin = 12;
            const footerH = 10;
            const usableW = pageW - margin * 2;
            const usableH = pageH - margin * 2 - footerH;

            // rows per page estimate (~28 rows fit with header)
            const ROWS_PER_PAGE = 22;
            const totalPages = Math.max(1, Math.ceil(items.length / ROWS_PER_PAGE));

            for (let page = 0; page < totalPages; page++) {
                if (page > 0) doc.addPage();
                const chunk = items.slice(page * ROWS_PER_PAGE, (page + 1) * ROWS_PER_PAGE);
                const isLast = page === totalPages - 1;

                const container = document.createElement('div');
                container.style.cssText = 'position:fixed;left:-9999px;top:0;width:794px;background:#fff;padding:32px 40px;font-family:Tahoma,Arial,sans-serif;direction:rtl;color:#111;box-sizing:border-box;';
                const rowsHtml = chunk.map((i, idx) => {
                    const rowNum = page * ROWS_PER_PAGE + idx + 1;
                    return `<tr>
                        <td style="border:1px solid #333;padding:5px 6px;text-align:center;font-size:11px;">${Utils.toPersianNumber(rowNum)}</td>
                        <td style="border:1px solid #333;padding:5px 6px;text-align:center;font-size:11px;">${Utils.formatDate(i.date)}</td>
                        <td style="border:1px solid #333;padding:5px 6px;text-align:center;font-size:11px;">${Utils.escapeHtml(i.type)}</td>
                        <td style="border:1px solid #333;padding:5px 6px;text-align:center;font-size:11px;">${Utils.escapeHtml(i.desc||'')}</td>
                        <td style="border:1px solid #333;padding:5px 6px;text-align:center;font-size:11px;">${Utils.escapeHtml(i.beneficiary||'')}</td>
                        <td style="border:1px solid #333;padding:5px 6px;text-align:center;font-size:11px;">${Utils.escapeHtml(i.category||'')}</td>
                        <td style="border:1px solid #333;padding:5px 6px;text-align:center;font-size:11px;">${Utils.toPersianNumber(i.account||'')}</td>
                        <td style="border:1px solid #333;padding:5px 6px;text-align:center;font-size:11px;">${Utils.escapeHtml(i.method||'')}</td>
                        <td style="border:1px solid #333;padding:5px 6px;text-align:center;font-size:11px;font-weight:700;">${Utils.formatNumber(i.amount)}</td>
                    </tr>`;
                }).join('');

                let summaryHtml = '';
                if (isLast) {
                    summaryHtml = `<div style="font-size:13px;line-height:1.9;margin-top:14px;border-top:2px solid #6366f1;padding-top:10px;">
                        <div>جمع واریزی: <strong style="color:#10b981;">${Utils.formatNumber(meta.totalIn||0)}</strong> ریال</div>
                        <div>جمع هزینه: <strong style="color:#ef4444;">${Utils.formatNumber(meta.totalOut||0)}</strong> ریال</div>
                        ${meta.totalBook ? '<div>جمع دفتر: <strong>' + Utils.formatNumber(meta.totalBook) + '</strong> ریال</div>' : ''}
                        <div>تراز: <strong>${Utils.formatNumber((meta.totalIn||0)-(meta.totalOut||0))}</strong> ریال</div>
                    </div>`;
                }

                const titleExtra = meta.category ? ' — ' + Utils.escapeHtml(meta.category) : '';
                container.innerHTML = `
                    <div style="text-align:center;margin-bottom:12px;">
                        <h1 style="font-size:20px;margin:0 0 6px;">گزارش مالی${titleExtra}</h1>
                        <p style="font-size:11px;color:#555;margin:0;">
                            ${meta.account ? 'حساب: ' + Utils.toPersianNumber(meta.account) + ' | ' : 'همه حساب‌ها | '}
                            ${meta.fromDate ? 'از ' + Utils.formatDate(meta.fromDate) + ' ' : ''}
                            ${meta.toDate ? 'تا ' + Utils.formatDate(meta.toDate) + ' | ' : ''}
                            تهیه: ${Utils.formatDate(Utils.getToday())}
                        </p>
                    </div>
                    <table style="width:100%;border-collapse:collapse;">
                        <thead>
                            <tr style="background:#6366f1;color:#fff;">
                                <th style="border:1px solid #333;padding:7px;font-size:11px;">ردیف</th>
                                <th style="border:1px solid #333;padding:7px;font-size:11px;">تاریخ</th>
                                <th style="border:1px solid #333;padding:7px;font-size:11px;">نوع</th>
                                <th style="border:1px solid #333;padding:7px;font-size:11px;">شرح</th>
                                <th style="border:1px solid #333;padding:7px;font-size:11px;">ذینفع</th>
                                <th style="border:1px solid #333;padding:7px;font-size:11px;">دسته</th>
                                <th style="border:1px solid #333;padding:7px;font-size:11px;">حساب</th>
                                <th style="border:1px solid #333;padding:7px;font-size:11px;">روش</th>
                                <th style="border:1px solid #333;padding:7px;font-size:11px;">مبلغ</th>
                            </tr>
                        </thead>
                        <tbody>${rowsHtml}</tbody>
                    </table>
                    ${summaryHtml}
                `;
                document.body.appendChild(container);
                const canvas = await html2canvas(container, { scale: 2, useCORS: true, backgroundColor: '#ffffff' });
                document.body.removeChild(container);

                const imgW = usableW;
                const imgH = (canvas.height * imgW) / canvas.width;
                // if single page content taller than page, scale down slightly
                const finalH = Math.min(imgH, usableH);
                const finalW = imgH > usableH ? (usableW * usableH / imgH) : imgW;
                const offsetX = margin + (usableW - finalW) / 2;
                doc.addImage(canvas.toDataURL('image/jpeg', 0.93), 'JPEG', offsetX, margin, finalW, finalH);

                doc.setFontSize(9);
                doc.setTextColor(120);
                doc.text(Utils.toPersianNumber(page + 1) + ' / ' + Utils.toPersianNumber(totalPages), pageW / 2, pageH - 6, { align: 'center' });
            }

            doc.save(getReportFileBase() + '.pdf');
            Utils.showToast('PDF دانلود شد');
        } catch (e) { console.error(e); Utils.showToast('خطا در ساخت PDF', 'error'); }
    }

    // ---------- Backup ----------
    function getBackupHistory() {
        try { return JSON.parse(localStorage.getItem('backupHistory') || '[]'); }
        catch (_) { return []; }
    }
    function saveBackupHistory(list) {
        // keep last 20
        const trimmed = list.slice(0, 20);
        try { localStorage.setItem('backupHistory', JSON.stringify(trimmed)); if (Storage) Storage.saveKey('backupHistory', trimmed).catch(function(){}); }
        catch (_) { Utils.showToast('فضای تاریخچه پر است', 'warning'); }
    }
    function getNextBackupVersion() {
        const list = getBackupHistory();
        if (!list.length) return 1;
        return (list[0].version || 0) + 1;
    }
    function backupData() {
        const ver = getNextBackupVersion();
        const data = {
            version: '2.2.0',
            backupVersion: ver,
            exportedAt: new Date().toISOString(),
            jalaliDate: Utils.getToday(),
            username: localStorage.getItem('username') || '',
            accounts: DataStore.accounts,
            deposits: DataStore.deposits,
            transactions: DataStore.transactions,
            bookEntries: DataStore.bookEntries,
            categories: DataStore.categories,
            archive: DataStore.archive
        };
        const json = JSON.stringify(data);
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const fname = `hesabdari-v${ver}-${Utils.getToday().replace(/\//g, '-')}.json`;
        saveAs(blob, fname);
        // store in history (without full data if too large - store meta + data)
        const history = getBackupHistory();
        history.unshift({
            version: ver,
            date: Utils.getToday(),
            exportedAt: data.exportedAt,
            filename: fname,
            counts: {
                accounts: DataStore.accounts.length,
                deposits: DataStore.deposits.length,
                transactions: DataStore.transactions.length,
                book: DataStore.bookEntries.length
            },
            data: data  // full snapshot for in-app restore
        });
        // if storage fails, try without data payloads for older items
        try {
            saveBackupHistory(history);
        } catch (_) {
            history.forEach((h, i) => { if (i > 2) delete h.data; });
            saveBackupHistory(history);
        }
        Utils.showToast('پشتیبان نسخه ' + Utils.toPersianNumber(ver) + ' ذخیره شد');
        if (currentPage === 'more') renderBackupHistory();
    }
    function renderBackupHistory() {
        const list = getBackupHistory();
        const el = document.getElementById('backupHistoryList');
        const empty = document.getElementById('backupHistoryEmpty');
        if (!el) return;
        if (!list.length) {
            el.innerHTML = '';
            if (empty) empty.style.display = '';
            return;
        }
        if (empty) empty.style.display = 'none';
        el.innerHTML = list.map((b, idx) => `
            <div class="backup-item">
                <div class="bi-info">
                    <div class="bi-ver">نسخه ${Utils.toPersianNumber(b.version)}</div>
                    <div class="bi-date">${Utils.formatDate(b.date)} · ${Utils.toPersianNumber(b.counts?.accounts||0)} حساب · ${Utils.toPersianNumber(b.counts?.transactions||0)} تراکنش</div>
                </div>
                ${b.data ? `<button class="btn-edit" onclick="App.restoreFromHistory(${idx})">بازیابی</button>` : ''}
                <button class="btn-delete" onclick="App.deleteBackupHistory(${idx})"><i class="fas fa-trash"></i></button>
            </div>
        `).join('');
    }
    function restoreFromHistory(idx) {
        const list = getBackupHistory();
        const item = list[idx];
        if (!item || !item.data) { Utils.showToast('داده این نسخه موجود نیست', 'error'); return; }
        if (!confirm('بازیابی نسخه ' + item.version + '؟ اطلاعات فعلی جایگزین می‌شود.')) return;
        applyBackupData(item.data);
        Utils.showToast('نسخه ' + Utils.toPersianNumber(item.version) + ' بازیابی شد');
    }
    function deleteBackupHistory(idx) {
        if (!confirm('حذف این نسخه از تاریخچه؟')) return;
        const list = getBackupHistory();
        list.splice(idx, 1);
        saveBackupHistory(list);
        renderBackupHistory();
        Utils.showToast('حذف شد');
    }
    function applyBackupData(data) {
        DataStore.accounts = data.accounts || [];
        DataStore.deposits = data.deposits || [];
        DataStore.transactions = data.transactions || [];
        DataStore.bookEntries = data.bookEntries || [];
        DataStore.categories = data.categories || ['خرید','فروش','حقوق','اجاره','سایر'];
        DataStore.archive = data.archive || [];
        DataStore.normalizeData();
        DataStore.updateBalances();
        refreshPage(currentPage === 'more' ? 'home' : currentPage);
    }
    function restoreData(e) {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = function(ev) {
            try {
                let data = JSON.parse(ev.target.result);
                // پشتیبانی از بکاپ‌های تو در تو (data.accounts) و تخت (accounts)
                if (!data.accounts && data.data && data.data.accounts) {
                    const nested = data.data;
                    data = {
                        version: data.version || data.schemaVersion || '2.3.1',
                        backupVersion: data.backupVersion || data.version || data.schemaVersion,
                        exportedAt: data.createdAt || data.exportedAt,
                        jalaliDate: data.jalaliDate || '',
                        accounts: nested.accounts || [],
                        deposits: nested.deposits || [],
                        transactions: nested.transactions || [],
                        bookEntries: nested.bookEntries || [],
                        categories: nested.categories || [],
                        archive: nested.archive || []
                    };
                }
                if (!data.accounts) { Utils.showToast('فایل نامعتبر است', 'error'); return; }
                if (!confirm('اطلاعات فعلی جایگزین می‌شود. ادامه؟')) return;
                applyBackupData(data);
                // also add to history
                const ver = data.backupVersion || getNextBackupVersion();
                const history = getBackupHistory();
                history.unshift({
                    version: ver,
                    date: data.jalaliDate || Utils.getToday(),
                    exportedAt: data.exportedAt || new Date().toISOString(),
                    filename: file.name,
                    counts: {
                        accounts: (data.accounts||[]).length,
                        deposits: (data.deposits||[]).length,
                        transactions: (data.transactions||[]).length,
                        book: (data.bookEntries||[]).length
                    },
                    data: data
                });
                try { saveBackupHistory(history); } catch (_) {}
                Utils.showToast('بازیابی موفق');
            } catch (_) { Utils.showToast('خطا در خواندن فایل', 'error'); }
        };
        reader.readAsText(file);
        e.target.value = '';
    }
    function clearAllData() {
        if (!confirm('همه اطلاعات برای همیشه پاک می‌شود. مطمئنید؟')) return;
        if (!confirm('این عمل غیرقابل بازگشت است!')) return;
        DataStore.accounts = []; DataStore.deposits = []; DataStore.transactions = [];
        DataStore.bookEntries = []; DataStore.archive = [];
        DataStore.categories = ['خرید','فروش','حقوق','اجاره','سایر'];
        DataStore.save();
        Utils.showToast('همه اطلاعات پاک شد');
        navigate('home');
    }

    // ---------- Auth ----------
    function bufferToBase64url(buffer) {
        const bytes = new Uint8Array(buffer);
        let str = ''; bytes.forEach(b => str += String.fromCharCode(b));
        return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
    }
    function base64urlToBuffer(base64url) {
        const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
        const str = atob(base64);
        const bytes = new Uint8Array(str.length);
        for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i);
        return bytes.buffer;
    }
    function randomBuffer(len) { const a = new Uint8Array(len); crypto.getRandomValues(a); return a.buffer; }
    function getRpId() { return location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? location.hostname : location.hostname; }
    function isWebAuthnSupported() { return !!(window.PublicKeyCredential && navigator.credentials); }
    function hasBiometricCredential() { return !!localStorage.getItem('biometricCredentialId'); }

    function enterApp() {
        document.getElementById('loginOverlay').style.display = 'none';
        document.getElementById('appContainer').style.display = 'block';
        sessionStorage.setItem('loggedIn', 'true');
        initApp().catch(function(err) {
            console.error(err);
            Utils.showToast('خطا در بارگذاری داده‌ها', 'error');
        });
        updateAvatarUI();
    }
    function updateBiometricUI() {
        const has = hasBiometricCredential();
        const loginBtn = document.getElementById('biometricLoginBtn');
        const divider = document.getElementById('biometricDivider');
        if (loginBtn) loginBtn.style.display = (has && isWebAuthnSupported()) ? '' : 'none';
        if (divider) divider.style.display = (has && isWebAuthnSupported()) ? '' : 'none';
        const regBtn = document.getElementById('registerBiometricBtn');
        const remBtn = document.getElementById('removeBiometricBtn');
        if (regBtn) regBtn.style.display = has ? 'none' : '';
        if (remBtn) remBtn.style.display = has ? '' : 'none';
        const status = document.getElementById('biometricStatus');
        if (status) status.textContent = has ? 'اثر انگشت فعال است' : '';
    }
    async function registerBiometric() {
        if (!isWebAuthnSupported() || !window.isSecureContext) {
            Utils.showToast('اثر انگشت فقط روی HTTPS یا localhost کار می‌کند', 'warning'); return;
        }
        try {
            const cred = await navigator.credentials.create({
                publicKey: {
                    challenge: randomBuffer(32),
                    rp: { name: 'حساب', id: getRpId() },
                    user: { id: randomBuffer(16), name: 'user', displayName: 'کاربر' },
                    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
                    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' },
                    timeout: 60000
                }
            });
            if (cred) {
                localStorage.setItem('biometricCredentialId', bufferToBase64url(cred.rawId));
                Utils.showToast('اثر انگشت فعال شد');
                updateBiometricUI();
            }
        } catch (e) { Utils.showToast('خطا در ثبت اثر انگشت', 'error'); }
    }
    async function removeBiometric() {
        localStorage.removeItem('biometricCredentialId');
        Utils.showToast('اثر انگشت حذف شد');
        updateBiometricUI();
    }
    async function loginWithBiometric() {
        if (!hasBiometricCredential() || !isWebAuthnSupported()) return;
        try {
            const credId = localStorage.getItem('biometricCredentialId');
            await navigator.credentials.get({
                publicKey: {
                    challenge: randomBuffer(32),
                    allowCredentials: [{ type: 'public-key', id: base64urlToBuffer(credId) }],
                    userVerification: 'required', timeout: 60000
                }
            });
            enterApp();
        } catch (e) { /* user cancelled */ }
    }
    function hasUserAccount() {
        return !!(localStorage.getItem('passwordHash') && localStorage.getItem('passwordSalt'));
    }

    function showSetupOrLogin() {
        const has = hasUserAccount();
        const loginForm = document.getElementById('loginForm');
        const setupForm = document.getElementById('setupForm');
        const title = document.getElementById('loginTitle');
        const sub = document.getElementById('loginSubtitle');
        const hint = document.getElementById('loginHint');
        if (has) {
            if (loginForm) loginForm.style.display = '';
            if (setupForm) setupForm.style.display = 'none';
            if (title) title.textContent = 'ورود';
            if (sub) sub.textContent = 'به حساب خوش آمدید';
            if (hint) hint.textContent = 'نسخه ' + APP_VERSION_FA;
            const uname = localStorage.getItem('username') || '';
            const uEl = document.getElementById('loginUsername');
            if (uEl && uname) uEl.value = uname;
        } else {
            if (loginForm) loginForm.style.display = 'none';
            if (setupForm) setupForm.style.display = '';
            if (title) title.textContent = 'ساخت حساب';
            if (sub) sub.textContent = 'برای شروع، حساب کاربری بسازید';
            if (hint) hint.textContent = 'اولین ورود · نسخه ' + APP_VERSION_FA;
        }
        updateBiometricUI();
        updateAvatarUI();
    }

    async function setupAccount() {
        const username = (document.getElementById('setupUsername')?.value || '').trim();
        const pass = document.getElementById('setupPassword')?.value || '';
        const pass2 = document.getElementById('setupPassword2')?.value || '';
        const errEl = document.getElementById('setupError');
        if (!username || username.length < 2) {
            if (errEl) { errEl.textContent = 'نام کاربری حداقل ۲ کاراکتر'; errEl.style.display = 'block'; }
            return;
        }
        if (pass.length < 3) {
            if (errEl) { errEl.textContent = 'رمز حداقل ۳ کاراکتر'; errEl.style.display = 'block'; }
            return;
        }
        if (pass !== pass2) {
            if (errEl) { errEl.textContent = 'تکرار رمز مطابقت ندارد'; errEl.style.display = 'block'; }
            return;
        }
        const salt = generateSalt();
        const hash = await hashPassword(pass, salt);
        localStorage.setItem('passwordHash', hash);
        localStorage.setItem('passwordSalt', salt);
        localStorage.setItem('username', username);
        if (errEl) errEl.style.display = 'none';
        Utils.showToast('حساب ساخته شد');
        enterApp();
    }

    async function login() {
        const pass = document.getElementById('loginPassword')?.value || '';
        const username = (document.getElementById('loginUsername')?.value || '').trim();
        const storedHash = localStorage.getItem('passwordHash');
        const storedSalt = localStorage.getItem('passwordSalt');
        const storedUser = localStorage.getItem('username') || '';
        if (!storedHash || !storedSalt) {
            showSetupOrLogin();
            return;
        }
        if (storedUser && username && username !== storedUser) {
            const err = document.getElementById('loginError');
            if (err) { err.textContent = 'نام کاربری اشتباه است'; err.style.display = 'block'; }
            return;
        }
        const hash = await hashPassword(pass, storedSalt);
        if (hash === storedHash) {
            if (username) localStorage.setItem('username', username);
            enterApp();
        } else {
            const err = document.getElementById('loginError');
            if (err) { err.textContent = 'رمز عبور اشتباه است'; err.style.display = 'block'; }
        }
    }
    async function changePassword() {
        const oldP = document.getElementById('oldPassword')?.value || '';
        const newP = document.getElementById('newPassword')?.value || '';
        const conf = document.getElementById('confirmPassword')?.value || '';
        const errEl = document.getElementById('changePassError');
        const storedHash = localStorage.getItem('passwordHash');
        const storedSalt = localStorage.getItem('passwordSalt');
        if (storedHash && storedSalt) {
            const h = await hashPassword(oldP, storedSalt);
            if (h !== storedHash) {
                if (errEl) { errEl.textContent = 'رمز فعلی اشتباه است'; errEl.style.display = 'block'; }
                return;
            }
        }
        if (newP.length < 3) {
            if (errEl) { errEl.textContent = 'رمز جدید حداقل ۳ کاراکتر'; errEl.style.display = 'block'; }
            return;
        }
        if (newP !== conf) {
            if (errEl) { errEl.textContent = 'تکرار رمز مطابقت ندارد'; errEl.style.display = 'block'; }
            return;
        }
        const salt = generateSalt();
        const hash = await hashPassword(newP, salt);
        localStorage.setItem('passwordHash', hash);
        localStorage.setItem('passwordSalt', salt);
        closeChangePassword();
        Utils.showToast('رمز تغییر کرد');
    }
    function showChangePassword() {
        document.getElementById('changePasswordModal').style.display = 'flex';
        ['oldPassword','newPassword','confirmPassword'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
        const err = document.getElementById('changePassError'); if (err) err.style.display = 'none';
    }
    function closeChangePassword() {
        document.getElementById('changePasswordModal').style.display = 'none';
    }
    function logout() {
        sessionStorage.removeItem('loggedIn');
        document.getElementById('appContainer').style.display = 'none';
        document.getElementById('loginOverlay').style.display = 'flex';
        const pass = document.getElementById('loginPassword');
        if (pass) { pass.value = ''; setTimeout(() => pass.focus(), 100); }
        const err = document.getElementById('loginError'); if (err) err.style.display = 'none';
        updateBiometricUI();
    }

    // ---------- Init ----------
    function debounceSearch(section, callback, delay = 300) {
        clearTimeout(searchTimeouts[section]);
        searchTimeouts[section] = setTimeout(callback, delay);
    }
    async function initApp() {
        if (window.HesabReport) {
            HesabReport.attach({
                DataStore, Utils, formatAccountLabel, formatMoney, moneyUnitLabel,
                getDateFromSelects, setDateToSelects, populateDateSelects
            });
        }
        await DataStore.init();
        applyTheme(theme);
        document.querySelectorAll('.version-text').forEach(el => { el.textContent = 'نسخه ' + APP_VERSION_FA; });
        const loginHint = document.getElementById('loginHint');
        if (loginHint && !localStorage.getItem('passwordHash')) {
            /* setup mode sets its own text */
        } else if (loginHint) {
            loginHint.textContent = 'نسخه ' + APP_VERSION_FA;
        }
        navigate('home');
        updateBiometricUI();
        const gsi = document.getElementById('globalSearchInput');
        if (gsi) gsi.addEventListener('input', () => debounceSearch('global', () => runGlobalSearch(gsi.value)));
        // search listeners
        const sa = document.getElementById('searchAccounts');
        if (sa) sa.addEventListener('input', () => debounceSearch('accounts', renderAccounts));
        const st = document.getElementById('searchTransactions');
        if (st) st.addEventListener('input', () => debounceSearch('transactions', renderTransactions));
        const sb = document.getElementById('searchBook');
        if (sb) sb.addEventListener('input', () => debounceSearch('book', renderBook));
        const sar = document.getElementById('searchArchive');
        if (sar) sar.addEventListener('input', () => debounceSearch('archive', renderArchive));
        // number inputs globally
        document.addEventListener('input', function(e) {
            if (e.target.classList.contains('account-number-input')) {
                formatAccountNumberInput(e);
                return; // هرگز جداکننده سه‌رقمی روی شماره حساب
            }
            if (e.target.classList.contains('number-input')) formatNumberInput(e);
            if (e.target.classList.contains('card-input')) formatCardInput(e);
        });
    }
    function init() {
        if (sessionStorage.getItem('loggedIn') === 'true') {
            document.getElementById('loginOverlay').style.display = 'none';
            document.getElementById('appContainer').style.display = 'block';
            initApp().catch(function(err) {
            console.error(err);
            Utils.showToast('خطا در بارگذاری داده‌ها', 'error');
        });
            updateBiometricUI();
        } else {
            document.getElementById('loginOverlay').style.display = 'flex';
            document.getElementById('appContainer').style.display = 'none';
            showSetupOrLogin();
            const passInput = document.getElementById('loginPassword');
            if (passInput && !passInput._enterBound) {
                passInput._enterBound = true;
                passInput.addEventListener('keypress', function(e) { if (e.key === 'Enter') login(); });
            }
            const setupPass2 = document.getElementById('setupPassword2');
            if (setupPass2 && !setupPass2._enterBound) {
                setupPass2._enterBound = true;
                setupPass2.addEventListener('keypress', function(e) { if (e.key === 'Enter') setupAccount(); });
            }
            if (hasUserAccount() && hasBiometricCredential() && window.isSecureContext && isWebAuthnSupported()) {
                setTimeout(() => {
                    if (sessionStorage.getItem('loggedIn') === 'true') return;
                    loginWithBiometric();
                }, 150);
            }
        }
    }

    // Public API
    return {
        toggleTheme: () => applyTheme(theme === 'dark' ? 'light' : 'dark'),
        login, loginWithBiometric, registerBiometric, removeBiometric, logout,
        setupAccount, changePassword, showChangePassword, closeChangePassword,
        navigate, openQuickAdd, closeQuickAdd, openAddModal, closeModal, submitModal,
        editItem, deleteItem, setTxFilter, setHomeAccountFilter,
        showReceipts, closeReceiptsModal, downloadReceipt, openReceiptFull, removeFormReceipt,
        openSettle, closeSettleModal, updateSettleSummary, confirmSettle,
        restoreFromArchive, deleteFromArchive, clearArchive, showArchive,
        showReport, generateAdvancedReport, exportExcelReportAdvanced, exportCSVReportAdvanced, exportPDFReport,
        backupData, restoreData, restoreFromHistory, deleteBackupHistory, clearAllData,
        setUserAvatar, saveUsername, saveAccountSettings, openAccountSettings, closeAccountSettings, togglePasswordVisibility,
        openSideMenu, closeSideMenu, setCurrency,
        addCategoryFromModal,
        openQuickAdd, closeQuickAdd, runGlobalSearch,
        exportSyncPackage, importSyncPackage,
        init
    };
})();

document.addEventListener('DOMContentLoaded', function() {
    App.init();
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('./sw.js').catch(function() {});
    }
});
