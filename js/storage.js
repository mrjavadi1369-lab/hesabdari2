/**
 * HesabStorage — IndexedDB با مهاجرت از localStorage
 * نسخه: 3.0.0
 */
(function (global) {
  'use strict';
  const DB_NAME = 'hesab_db';
  const DB_VER = 1;
  const STORE = 'kv';
  const DATA_KEYS = ['accounts', 'deposits', 'transactions', 'bookEntries', 'categories', 'archive', 'backupHistory'];

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbSet(key, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbSetMany(obj) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const os = tx.objectStore(STORE);
      Object.keys(obj).forEach((k) => os.put(obj[k], k));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function lsRead(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  async function loadAll() {
    let migrated = false;
    try {
      const flag = await idbGet('__migrated_v1');
      if (!flag) {
        const fromLs = {};
        DATA_KEYS.forEach((k) => {
          fromLs[k] = lsRead(k, k === 'categories' ? ['خرید', 'فروش', 'حقوق', 'اجاره', 'سایر'] : []);
        });
        const hasData = DATA_KEYS.some((k) => {
          const v = fromLs[k];
          return Array.isArray(v) ? v.length > 0 : !!v;
        });
        if (hasData) {
          await idbSetMany(fromLs);
          migrated = true;
        }
        await idbSet('__migrated_v1', true);
        // پاک کردن دادهٔ حجیم از localStorage بعد از مهاجرت موفق
        if (migrated) {
          DATA_KEYS.forEach((k) => {
            try { localStorage.removeItem(k); } catch (_) {}
          });
        }
      }
    } catch (e) {
      console.warn('[HesabStorage] migrate failed, fallback LS', e);
      const out = {};
      DATA_KEYS.forEach((k) => {
        out[k] = lsRead(k, k === 'categories' ? ['خرید', 'فروش', 'حقوق', 'اجاره', 'سایر'] : []);
      });
      return out;
    }

    const out = {};
    for (const k of DATA_KEYS) {
      const v = await idbGet(k);
      if (v === undefined) {
        out[k] = k === 'categories' ? ['خرید', 'فروش', 'حقوق', 'اجاره', 'سایر'] : [];
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  async function saveAll(data) {
    const payload = {};
    DATA_KEYS.forEach((k) => {
      if (data[k] !== undefined) payload[k] = data[k];
    });
    try {
      await idbSetMany(payload);
    } catch (e) {
      // fallback localStorage
      try {
        Object.keys(payload).forEach((k) => localStorage.setItem(k, JSON.stringify(payload[k])));
      } catch (e2) {
        throw e2.name === 'QuotaExceededError' ? e2 : e;
      }
    }
  }

  async function saveKey(key, value) {
    try {
      await idbSet(key, value);
    } catch (e) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch (e2) {
        throw e2;
      }
    }
  }

  global.HesabStorage = { loadAll, saveAll, saveKey, DATA_KEYS };
})(typeof window !== 'undefined' ? window : self);
