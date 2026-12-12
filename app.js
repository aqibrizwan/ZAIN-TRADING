/* ============================================================
   ZAIN TRADING - plain JavaScript app (no framework, no build)
   One file: storage, domain rules, state, screens, charts.
   Data lives in localStorage under the same keys the app always
   used, so existing records and backups keep working.
   ============================================================ */
(function () {
  "use strict";

  /* ==========================================================
     1. Format helpers
     ========================================================== */
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  var groupFormatter = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

  function round2(value) {
    var n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 100) / 100;
  }

  function toNumber(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : 0;
    if (typeof value !== "string") return 0;
    var cleaned = value.replace(/[^0-9.-]/g, "");
    if (cleaned === "" || cleaned === "-" || cleaned === ".") return 0;
    var n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }

  function formatMoney(value) {
    return "Rs " + groupFormatter.format(round2(value));
  }

  function formatNumber(value) {
    return groupFormatter.format(round2(value));
  }

  function sanitizeDecimal(input) {
    var out = String(input == null ? "" : input).replace(/[^0-9.]/g, "");
    var firstDot = out.indexOf(".");
    if (firstDot !== -1) {
      out = out.slice(0, firstDot + 1) + out.slice(firstDot + 1).replace(/\./g, "");
    }
    if (out.length > 14) out = out.slice(0, 14);
    return out;
  }

  function sanitizeSignedDecimal(input) {
    var out = String(input == null ? "" : input).replace(/[^0-9.-]/g, "");
    var negative = out.trimStart().startsWith("-");
    out = out.replace(/-/g, "");
    var firstDot = out.indexOf(".");
    if (firstDot !== -1) {
      out = out.slice(0, firstDot + 1) + out.slice(firstDot + 1).replace(/\./g, "");
    }
    if (out.length > 14) out = out.slice(0, 14);
    return negative ? "-" + out : out;
  }

  function sanitizePhone(input) {
    var out = String(input == null ? "" : input).replace(/[^0-9+]/g, "");
    out = out.replace(/(?!^)\+/g, "");
    return out.slice(0, 16);
  }

  function digitsOnly(phone) {
    return String(phone == null ? "" : phone).replace(/\D/g, "");
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function toISODate(date) {
    var d = date instanceof Date ? date : new Date(date == null ? Date.now() : date);
    if (Number.isNaN(d.getTime())) return "";
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function todayISO() {
    return toISODate(new Date());
  }

  function parseISO(iso) {
    if (!iso) return null;
    var parts = String(iso).split("-").map(Number);
    var y = parts[0], m = parts[1], d = parts[2];
    if (!y || !m || !d) return null;
    var date = new Date(y, m - 1, d);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function formatDate(iso) {
    var d = parseISO(iso);
    if (!d) return "—";
    return pad2(d.getDate()) + " " + MONTHS[d.getMonth()] + " " + d.getFullYear();
  }

  function relativeDay(iso) {
    var today = todayISO();
    if (iso === today) return "Today";
    var yesterday = toISODate(new Date(Date.now() - 86400000));
    if (iso === yesterday) return "Yesterday";
    return formatDate(iso);
  }

  function normalizeName(name) {
    return String(name == null ? "" : name)
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  function uid(prefix) {
    return (prefix || "id") + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function receiptRef(n) {
    return "R-" + String(n == null ? 0 : n).padStart(4, "0");
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* ==========================================================
     2. Storage (namespaced, guarded, with automatic migration)
     ========================================================== */
  var NS = "zainTrading";
  var memoryStore = {};

  var KEYS = {
    session: NS + ":session",
    settings: NS + ":settings",
    customers: NS + ":customers",
    entries: NS + ":entries",
    counter: NS + ":counter",
    credits: NS + ":credits",
    creditPayments: NS + ":creditPayments",
    dataVersion: NS + ":dataVersion",
  };

  /* v2: credits gained `mode` + `entryId`. v3: credits gained `reason`
     and customers gained `company`. Old data migrates automatically. */
  var DATA_VERSION = 3;

  function rawGet(store, key) {
    try {
      return store.getItem(key);
    } catch (err) {
      return memoryStore[key] != null ? memoryStore[key] : null;
    }
  }

  function rawSet(store, key, value) {
    try {
      store.setItem(key, value);
      return true;
    } catch (err) {
      memoryStore[key] = value;
      return false;
    }
  }

  function rawRemove(store, key) {
    try {
      store.removeItem(key);
    } catch (err) { /* ignore */ }
    delete memoryStore[key];
  }

  var localStore = (function () {
    try {
      var probe = NS + ":__probe__";
      window.localStorage.setItem(probe, "1");
      window.localStorage.removeItem(probe);
      return window.localStorage;
    } catch (err) {
      return null;
    }
  })();

  var tempStore = (function () {
    try {
      var probe = NS + ":__probe2__";
      window.sessionStorage.setItem(probe, "1");
      window.sessionStorage.removeItem(probe);
      return window.sessionStorage;
    } catch (err) {
      return null;
    }
  })();

  function decode(raw, fallback) {
    if (raw === null || raw === undefined) return fallback;
    try {
      return JSON.parse(raw);
    } catch (err) {
      return fallback;
    }
  }

  var storage = {
    get: function (key, fallback) {
      var store = localStore || window.localStorage;
      return decode(rawGet(store, key), fallback);
    },
    set: function (key, value) {
      var store = localStore || window.localStorage;
      return rawSet(store, key, JSON.stringify(value));
    },
    remove: function (key) {
      var store = localStore || window.localStorage;
      rawRemove(store, key);
    },
  };

  var tempStorage = {
    get: function (key, fallback) {
      var store = tempStore || window.sessionStorage;
      return decode(rawGet(store, key), fallback);
    },
    set: function (key, value) {
      var store = tempStore || window.sessionStorage;
      return rawSet(store, key, JSON.stringify(value));
    },
    remove: function (key) {
      var store = tempStore || window.sessionStorage;
      rawRemove(store, key);
    },
  };

  function normalizeCredits(list) {
    if (!Array.isArray(list)) return [];
    return list.map(function (item) {
      return Object.assign({}, item, {
        mode: item.mode === "money" || item.mode === "items" ? item.mode : "items",
        entryId: typeof item.entryId === "string" ? item.entryId : null,
        reason: typeof item.reason === "string" ? item.reason : "",
        amount: Number.isFinite(item.amount) ? item.amount : 0,
      });
    });
  }

  function normalizeCustomers(list) {
    if (!Array.isArray(list)) return [];
    return list.map(function (item) {
      return Object.assign({}, item, {
        company: typeof item.company === "string" ? item.company : "",
      });
    });
  }

  function migrateData() {
    try {
      var version = storage.get(KEYS.dataVersion, 1);
      if (Number(version) >= DATA_VERSION) return;
      storage.set(KEYS.credits, normalizeCredits(storage.get(KEYS.credits, [])));
      storage.set(KEYS.customers, normalizeCustomers(storage.get(KEYS.customers, [])));
      storage.set(KEYS.dataVersion, DATA_VERSION);
    } catch (err) { /* never block the app on migration */ }
  }

  var sessionStore = {
    read: function () {
      return storage.get(KEYS.session, null) || tempStorage.get(KEYS.session, null);
    },
    write: function (record) {
      if (record && record.stayLoggedIn) {
        tempStorage.remove(KEYS.session);
        storage.set(KEYS.session, record);
      } else {
        storage.remove(KEYS.session);
        tempStorage.set(KEYS.session, record);
      }
    },
    clear: function () {
      storage.remove(KEYS.session);
      tempStorage.remove(KEYS.session);
    },
  };

  function exportEverything() {
    return {
      app: "ZAIN TRADING - KHATA",
      version: 1,
      dataVersion: DATA_VERSION,
      exportedAt: new Date().toISOString(),
      settings: storage.get(KEYS.settings, null),
      customers: storage.get(KEYS.customers, []),
      entries: storage.get(KEYS.entries, []),
      counter: storage.get(KEYS.counter, { customer: 0, entry: 0 }),
      credits: storage.get(KEYS.credits, []),
      creditPayments: storage.get(KEYS.creditPayments, []),
    };
  }

  function importEverything(payload) {
    storage.set(KEYS.settings, payload.settings);
    storage.set(KEYS.customers, normalizeCustomers(payload.customers));
    storage.set(KEYS.entries, payload.entries);
    storage.set(KEYS.counter, payload.counter);
    storage.set(KEYS.credits, normalizeCredits(payload.credits));
    storage.set(
      KEYS.creditPayments,
      Array.isArray(payload.creditPayments) ? payload.creditPayments : []
    );
    storage.set(KEYS.dataVersion, DATA_VERSION);
  }

  function isValidBackup(payload) {
    return Boolean(
      payload &&
        typeof payload === "object" &&
        payload.app === "ZAIN TRADING - KHATA" &&
        Array.isArray(payload.customers) &&
        Array.isArray(payload.entries) &&
        payload.settings &&
        typeof payload.settings === "object"
    );
  }

  /* ==========================================================
     3. Domain rules
     ========================================================== */
  var DEFAULT_USERNAME = "Rizwan";
  var DEFAULT_PASSWORD = "5158";
  var EMPTY_COUNTER = { customer: 0, entry: 0 };

  /* Non reversible fingerprint - the password is never stored plainly. */
  function fingerprint(text) {
    var value = String(text == null ? "" : text);
    var h1 = 0x811c9dc5 >>> 0;
    var h2 = 0x9e3779b9 >>> 0;
    for (var i = 0; i < value.length; i += 1) {
      var code = value.charCodeAt(i);
      h1 = Math.imul(h1 ^ code, 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (code + i + 1), 2246822519) >>> 0;
    }
    return "fp" + h1.toString(36) + h2.toString(36);
  }

  function defaultSettings() {
    return {
      username: DEFAULT_USERNAME,
      secret: fingerprint(DEFAULT_PASSWORD),
      stayLoggedIn: true,
    };
  }

  function checkCredentials(settings, username, password) {
    var userOk =
      normalizeName(username) === normalizeName((settings && settings.username) || DEFAULT_USERNAME);
    var passOk = fingerprint(password) === (settings && settings.secret);
    return userOk && passOk;
  }

  function normalizePhone(phone) {
    var d = digitsOnly(phone);
    if (!d) return "";
    if (d.startsWith("0092")) d = "0" + d.slice(4);
    else if (d.startsWith("92") && d.length > 10) d = "0" + d.slice(2);
    return d;
  }

  function makeItem() {
    return { id: uid("it"), desc: "", qty: "", price: "" };
  }

  function normalizeItems(items) {
    return (items || [])
      .map(function (item) {
        var qty = toNumber(item.qty);
        var price = toNumber(item.price);
        return {
          id: item.id || uid("it"),
          desc: String(item.desc == null ? "" : item.desc).trim().replace(/\s+/g, " "),
          qty: qty,
          price: price,
          subtotal: round2(qty * price),
        };
      })
      .filter(function (item) {
        return item.desc || item.qty || item.price;
      });
  }

  function itemsTotal(items) {
    return round2(
      (items || []).reduce(function (sum, item) {
        return sum + round2(item.subtotal || 0);
      }, 0)
    );
  }

  function findCustomer(customers, name, phone) {
    var targetName = normalizeName(name);
    var targetPhone = normalizePhone(phone);
    if (!targetName && !targetPhone) return null;
    return (
      (customers || []).find(function (customer) {
        if (targetName && normalizeName(customer.name) === targetName) return true;
        if (targetPhone && normalizePhone(customer.phone) === targetPhone) return true;
        return false;
      }) || null
    );
  }

  /* Every search box matches name, company, phone and number. */
  function searchCustomers(customers, query) {
    var list = customers || [];
    var raw = String(query == null ? "" : query).trim();
    if (!raw) return list;
    var name = normalizeName(raw);
    var phone = digitsOnly(raw);
    var number = raw.replace(/^#/, "");
    return list.filter(function (customer) {
      if (name && normalizeName(customer.name).includes(name)) return true;
      if (name && normalizeName(customer.company || "").includes(name)) return true;
      if (phone && digitsOnly(customer.phone).includes(phone)) return true;
      if (/^\d+$/.test(number) && String(customer.number) === number) return true;
      return false;
    });
  }

  function newestFirst(entries) {
    return (entries || []).slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return (b.number || 0) - (a.number || 0);
    });
  }

  function chronological(entries) {
    return (entries || []).slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return (a.number || 0) - (b.number || 0);
    });
  }

  /* Previous balance carried into each entry. Money-only credit entries
     sit outside the balance chain: their totals stay at Rs 0. */
  function recomputeSnapshots(entries) {
    var groups = new Map();
    (entries || []).forEach(function (entry) {
      var list = groups.get(entry.customerId) || [];
      list.push(entry);
      groups.set(entry.customerId, list);
    });

    var patched = new Map();
    groups.forEach(function (list) {
      var carried = 0;
      chronological(list).forEach(function (entry) {
        var moneyOnly = entry.creditMode === "money" && !(entry.items && entry.items.length);
        if (moneyOnly) {
          patched.set(entry.id, { carried: 0, total: 0, remaining: 0 });
          return;
        }
        var total = round2(carried + entry.itemsTotal);
        var remaining = round2(total - entry.paid);
        patched.set(entry.id, { carried: round2(carried), total: total, remaining: remaining });
        carried = remaining;
      });
    });

    return (entries || []).map(function (entry) {
      var snapshot = patched.get(entry.id);
      return snapshot ? Object.assign({}, entry, snapshot) : entry;
    });
  }

  function balanceOf(entries, customerId) {
    return round2(
      (entries || [])
        .filter(function (entry) {
          return entry.customerId === customerId;
        })
        .reduce(function (sum, entry) {
          return sum + round2(entry.itemsTotal - entry.paid);
        }, 0)
    );
  }

  function statsFor(entries, customerId) {
    var list = (entries || []).filter(function (entry) {
      return entry.customerId === customerId;
    });
    var billed = round2(
      list.reduce(function (sum, entry) {
        return sum + entry.itemsTotal;
      }, 0)
    );
    var paid = round2(
      list.reduce(function (sum, entry) {
        return sum + entry.paid;
      }, 0)
    );
    var sorted = newestFirst(list);
    return {
      count: list.length,
      billed: billed,
      paid: paid,
      balance: round2(billed - paid),
      lastDate: sorted.length ? sorted[0].date : null,
    };
  }

  function totalsFor(customers, entries) {
    var balances = (customers || []).map(function (customer) {
      return balanceOf(entries, customer.id);
    });
    var outstanding = round2(
      balances.reduce(function (sum, value) {
        return sum + Math.max(0, value);
      }, 0)
    );
    var advance = round2(
      balances.reduce(function (sum, value) {
        return sum + Math.max(0, -value);
      }, 0)
    );
    var today = todayISO();
    var todays = (entries || []).filter(function (entry) {
      return entry.date === today;
    });
    var todaysAmount = round2(
      todays.reduce(function (sum, entry) {
        return sum + entry.itemsTotal;
      }, 0)
    );
    var todaysPaid = round2(
      todays.reduce(function (sum, entry) {
        return sum + entry.paid;
      }, 0)
    );
    return {
      customers: (customers || []).length,
      entries: (entries || []).length,
      outstanding: outstanding,
      advance: advance,
      todaysCount: todays.length,
      todaysAmount: todaysAmount,
      todaysPaid: todaysPaid,
    };
  }

  function receiptText(entry) {
    var money = function (value) {
      return "Rs " + formatNumber(value);
    };
    var creditAmount = round2(entry.creditAmount || 0);
    var moneyOnly = creditAmount > 0 && !(entry.items && entry.items.length);
    var lines = [];
    lines.push("ZAIN TRADING");
    lines.push("KHATA RECEIPT");
    lines.push("------------------------");
    lines.push("Customer No: #" + entry.customerNumber);
    lines.push("Name: " + entry.customerName);
    if (entry.company) lines.push("Company: " + entry.company);
    if (entry.phone) lines.push("Phone: " + entry.phone);
    lines.push("Date: " + formatDate(entry.date));
    lines.push("------------------------");
    if (moneyOnly) {
      lines.push("Credit: " + money(creditAmount));
      lines.push("------------------------");
      lines.push("Thank you");
      return lines.join("\n");
    }
    if (entry.items && entry.items.length) {
      entry.items.forEach(function (item, index) {
        lines.push(
          index +
            1 +
            ". " +
            item.desc +
            " | " +
            formatNumber(item.qty) +
            " x " +
            money(item.price) +
            " = " +
            money(item.subtotal)
        );
      });
      if (creditAmount > 0) lines.push("Credit: " + money(creditAmount));
    } else {
      lines.push("Payment received");
    }
    lines.push("------------------------");
    if (entry.carried) lines.push("Previous Balance: " + money(entry.carried));
    lines.push("Total Balance: " + money(entry.total));
    lines.push("Amount Paid: " + money(entry.paid));
    lines.push("Remaining Balance: " + money(entry.remaining));
    lines.push("------------------------");
    lines.push("Thank you");
    return lines.join("\n");
  }

  function whatsappLink(entry) {
    var phone = normalizePhone(entry.phone);
    var text = encodeURIComponent(receiptText(entry));
    var base = phone && phone.length >= 10 ? "https://wa.me/" + phone : "https://wa.me/";
    return base + "?text=" + text;
  }

  /* Exact message when a change would push credit below payments
     already received for that customer. */
  var NEGATIVE_PENDING_MESSAGE =
    "Payments received exceed the remaining credit. Edit or delete the related payments first.";

  /* ==========================================================
     4. Icons - small inline SVG set (lucide style)
     ========================================================== */
  var ICON_PATHS = {
    notebook: '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    credit: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
    gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    chevronRight: '<path d="m9 18 6-6-6-6"/>',
    arrowLeft: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    plusCircle: '<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/><path d="M12 8v8"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
    pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>',
    receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M14 8H8"/><path d="M16 12H8"/><path d="M13 16H8"/>',
    save: '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
    banknote: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01"/><path d="M18 12h.01"/>',
    wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
    calendar: '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
    hash: '<path d="M4 9h16"/><path d="M4 15h16"/><path d="M10 3 8 21"/><path d="m16 3-2 18"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    alertCircle: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
    key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
    database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
    user: '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
    userCircle: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="10" r="3"/><path d="M7 20.7a8 8 0 0 1 10 0"/>',
    printer: '<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
    message: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
    phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
    scroll: '<path d="M15 12h-5"/><path d="M15 8h-5"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/><path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3"/>',
    barChart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="m10 17 5-5-5-5"/><path d="M15 12H3"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    edit: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4Z"/>',
  };

  function ic(name, size, stroke) {
    var d = ICON_PATHS[name] || "";
    var s = size || 18;
    var sw = stroke || 2.2;
    return (
      '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="' + sw + '" stroke-linecap="round" ' +
      'stroke-linejoin="round" aria-hidden="true">' + d + "</svg>"
    );
  }

  function logoMark(size, radius) {
    var s = size || 48;
    var r = radius || 14;
    var inner = Math.round(s * 0.62);
    return (
      '<span class="logo-mark" style="width:' + s + "px;height:" + s + "px;border-radius:" + r + 'px" aria-hidden="true">' +
      '<svg width="' + inner + '" height="' + inner + '" viewBox="0 0 48 48" fill="none">' +
      '<rect x="12.5" y="8.5" width="23" height="31" rx="3.5" fill="#F9FBFD"/>' +
      '<rect x="17" y="14.5" width="14" height="2.6" rx="1.3" fill="#4F7098"/>' +
      '<rect x="17" y="20.5" width="14" height="2.6" rx="1.3" fill="#B7C8DC"/>' +
      '<rect x="17" y="26.5" width="9.5" height="2.6" rx="1.3" fill="#B7C8DC"/>' +
      '<rect x="17" y="32.5" width="14" height="2.6" rx="1.3" fill="#42607F"/>' +
      "</svg></span>"
    );
  }

  /* expose helpers to later chunks */
  window.__ZT = {
    MONTHS: MONTHS,
    round2: round2,
    toNumber: toNumber,
    formatMoney: formatMoney,
    formatNumber: formatNumber,
    sanitizeDecimal: sanitizeDecimal,
    sanitizeSignedDecimal: sanitizeSignedDecimal,
    sanitizePhone: sanitizePhone,
    digitsOnly: digitsOnly,
    toISODate: toISODate,
    todayISO: todayISO,
    formatDate: formatDate,
    relativeDay: relativeDay,
    normalizeName: normalizeName,
    uid: uid,
    receiptRef: receiptRef,
    esc: esc,
    KEYS: KEYS,
    DATA_VERSION: DATA_VERSION,
    storage: storage,
    tempStorage: tempStorage,
    sessionStore: sessionStore,
    migrateData: migrateData,
    exportEverything: exportEverything,
    importEverything: importEverything,
    isValidBackup: isValidBackup,
    fingerprint: fingerprint,
    defaultSettings: defaultSettings,
    checkCredentials: checkCredentials,
    DEFAULT_USERNAME: DEFAULT_USERNAME,
    EMPTY_COUNTER: EMPTY_COUNTER,
    normalizePhone: normalizePhone,
    makeItem: makeItem,
    normalizeItems: normalizeItems,
    itemsTotal: itemsTotal,
    findCustomer: findCustomer,
    searchCustomers: searchCustomers,
    newestFirst: newestFirst,
    chronological: chronological,
    recomputeSnapshots: recomputeSnapshots,
    balanceOf: balanceOf,
    statsFor: statsFor,
    totalsFor: totalsFor,
    receiptText: receiptText,
    whatsappLink: whatsappLink,
    NEGATIVE_PENDING_MESSAGE: NEGATIVE_PENDING_MESSAGE,
    ic: ic,
    logoMark: logoMark,
  };
})();

/* ============================================================
   5. Application state + mutations
   ============================================================ */
(function () {
  "use strict";
  var Z = window.__ZT;
  var storage = Z.storage;
  var KEYS = Z.KEYS;
  var round2 = Z.round2;
  var toNumber = Z.toNumber;
  var formatMoney = Z.formatMoney;
  var todayISO = Z.todayISO;
  var uid = Z.uid;
  var findCustomer = Z.findCustomer;
  var normalizeItems = Z.normalizeItems;
  var itemsTotal = Z.itemsTotal;
  var normalizePhone = Z.normalizePhone;
  var recomputeSnapshots = Z.recomputeSnapshots;
  var balanceOf = Z.balanceOf;
  var statsFor = Z.statsFor;
  var totalsFor = Z.totalsFor;
  var defaultSettings = Z.defaultSettings;
  var checkCredentials = Z.checkCredentials;
  var EMPTY_COUNTER = Z.EMPTY_COUNTER;
  var sessionStore = Z.sessionStore;
  var isValidBackup = Z.isValidBackup;
  var importEverything = Z.importEverything;
  var NEGATIVE_PENDING_MESSAGE = Z.NEGATIVE_PENDING_MESSAGE;

  function loadSettings() {
    var stored = storage.get(KEYS.settings, null);
    var base = defaultSettings();
    if (!stored || typeof stored !== "object") return base;
    return {
      username:
        typeof stored.username === "string" && stored.username ? stored.username : base.username,
      secret: typeof stored.secret === "string" && stored.secret ? stored.secret : base.secret,
      stayLoggedIn: stored.stayLoggedIn !== false,
    };
  }

  function loadCounter() {
    var stored = storage.get(KEYS.counter, null);
    if (!stored || typeof stored !== "object") return Object.assign({}, EMPTY_COUNTER);
    return {
      customer: Number.isFinite(stored.customer) ? stored.customer : 0,
      entry: Number.isFinite(stored.entry) ? stored.entry : 0,
    };
  }

  function loadList(key) {
    var stored = storage.get(key, []);
    return Array.isArray(stored) ? stored : [];
  }

  var S = {
    settings: loadSettings(),
    customers: loadList(KEYS.customers),
    entries: loadList(KEYS.entries),
    credits: loadList(KEYS.credits),
    creditPayments: loadList(KEYS.creditPayments),
    counter: loadCounter(),
    session: sessionStore.read(),

    tab: "khata",
    tabDir: 1,
    tabAnimate: false,
    overlays: [],       /* stack: detail / edit / receipt / history */
    sheet: null,        /* receive payment / edit credit / edit payment */
    dialog: null,       /* confirm dialogs */
    menuOpen: false,
    success: null,
    toasts: [],

    /* per-screen view state */
    khata: null,        /* form state, created below */
    query: { customers: "", credit: "" },
    filter: "all",
    chart: { view: "customer", period: "7d", selection: null },
    login: { username: Z.DEFAULT_USERNAME, password: "", errors: {}, formError: "", shake: false },
    settingsForm: { current: "", next: "", confirm: "", errors: {} },
    draft: null,        /* half finished khata form (in memory only) */
    numCache: {},       /* animated number cache */
    focusKey: null,
    focusStart: null,
    focusEnd: null,
  };

  function emptyForm() {
    return {
      name: "",
      phone: "",
      company: "",
      date: todayISO(),
      items: [Z.makeItem()],
      paid: "",
      credit: false,
      creditAmount: "",
      reason: "",
    };
  }

  S.khata = { form: emptyForm(), errors: {}, nameFocused: false, saved: false, savedTimer: null };

  /* ---------------- persistence ---------------- */
  function persist() {
    storage.set(KEYS.settings, S.settings);
    storage.set(KEYS.customers, S.customers);
    storage.set(KEYS.entries, S.entries);
    storage.set(KEYS.credits, S.credits);
    storage.set(KEYS.creditPayments, S.creditPayments);
    storage.set(KEYS.counter, S.counter);
    if (S.session) sessionStore.write(S.session);
  }

  /* ---------------- auth ---------------- */
  function login(username, password) {
    if (checkCredentials(S.settings, username, password)) {
      S.session = {
        username: S.settings.username || Z.DEFAULT_USERNAME,
        since: Date.now(),
        stayLoggedIn: S.settings.stayLoggedIn !== false,
      };
      sessionStore.write(S.session);
      return { ok: true };
    }
    return { ok: false, message: "Incorrect username or password. Please try again." };
  }

  function logout() {
    sessionStore.clear();
    S.session = null;
  }

  function setStayLoggedIn(value) {
    var next = Boolean(value);
    S.settings = Object.assign({}, S.settings, { stayLoggedIn: next });
    if (S.session) {
      S.session = Object.assign({}, S.session, { stayLoggedIn: next });
      sessionStore.write(S.session);
    }
    storage.set(KEYS.settings, S.settings);
  }

  function changePassword(current, next) {
    if (!checkCredentials(S.settings, S.settings.username, current)) {
      return { ok: false, message: "The current password is not correct." };
    }
    S.settings = Object.assign({}, S.settings, { secret: Z.fingerprint(next) });
    storage.set(KEYS.settings, S.settings);
    return { ok: true };
  }

  /* ---------------- selectors ---------------- */
  function getCustomer(id) {
    return (
      S.customers.find(function (c) { return c.id === id; }) || null
    );
  }

  /* Pending credit: all credit amounts minus all payments, never negative. */
  function creditPendingMap() {
    var map = new Map();
    S.credits.forEach(function (item) {
      map.set(item.customerId, round2((map.get(item.customerId) || 0) + (item.amount || 0)));
    });
    S.creditPayments.forEach(function (item) {
      map.set(item.customerId, round2((map.get(item.customerId) || 0) - (item.amount || 0)));
    });
    var clamped = new Map();
    map.forEach(function (value, key) {
      clamped.set(key, Math.max(0, round2(value)));
    });
    return clamped;
  }

  function pendingForCustomer(customerId) {
    return creditPendingMap().get(customerId) || 0;
  }

  function paymentsForCustomer(customerId) {
    return round2(
      S.creditPayments
        .filter(function (item) { return item.customerId === customerId; })
        .reduce(function (sum, item) { return sum + (item.amount || 0); }, 0)
    );
  }

  function totalPendingCredit() {
    var map = creditPendingMap();
    var sum = 0;
    map.forEach(function (value) { sum += Math.max(0, value); });
    return round2(sum);
  }

  /* ---------------- khata writes ---------------- */
  function saveEntry(draft) {
    var items = normalizeItems(draft.items);
    var amount = itemsTotal(items);
    var creditExplicit = draft.credit ? round2(toNumber(draft.creditAmount)) : 0;
    var moneyOnly = Boolean(draft.credit) && creditExplicit > 0 && items.length === 0;
    var paid = moneyOnly ? 0 : round2(toNumber(draft.paid));
    var name = String(draft.name == null ? "" : draft.name).trim().replace(/\s+/g, " ");
    var phone = String(draft.phone == null ? "" : draft.phone).trim();
    var company = String(draft.company == null ? "" : draft.company).trim().replace(/\s+/g, " ");
    var reason = draft.credit
      ? String(draft.reason == null ? "" : draft.reason).trim().replace(/\s+/g, " ")
      : "";
    var date = draft.date || todayISO();
    var isEdit = Boolean(draft.id);

    var nextCustomers = S.customers;
    var nextCounter = S.counter;

    var customer = draft.customerId
      ? S.customers.find(function (item) { return item.id === draft.customerId; }) || null
      : null;
    if (!customer && !isEdit) customer = findCustomer(S.customers, name, phone);

    if (!customer) {
      var number = nextCounter.customer + 1;
      customer = { id: uid("c"), number: number, name: name, phone: phone, company: company, createdAt: Date.now() };
      nextCustomers = S.customers.concat([customer]);
      nextCounter = Object.assign({}, nextCounter, { customer: number });
    } else if (!isEdit) {
      /* The latest non-empty company name wins; empty never overwrites. */
      var updated = customer;
      if (company && company !== customer.company) updated = Object.assign({}, updated, { company: company });
      if (phone && normalizePhone(phone) !== normalizePhone(customer.phone)) {
        updated = Object.assign({}, updated, { phone: phone });
      }
      if (updated !== customer) {
        nextCustomers = S.customers.map(function (item) {
          return item.id === updated.id ? updated : item;
        });
        customer = updated;
      }
    }

    var entry;
    var nextEntries;

    if (isEdit) {
      var existing = S.entries.find(function (item) { return item.id === draft.id; });
      if (!existing) return null;
      var moneyOnlyExisting = existing.creditMode === "money" && !(items && items.length);
      entry = Object.assign({}, existing, {
        customerId: customer.id,
        customerNumber: customer.number,
        customerName: customer.name,
        phone: customer.phone,
        company: customer.company || "",
        date: date,
        items: items,
        itemsTotal: amount,
        paid: moneyOnlyExisting ? 0 : paid,
        kind: items.length ? "sale" : existing.creditMode === "money" ? "credit" : "payment",
        updatedAt: Date.now(),
      });
      nextEntries = S.entries.map(function (item) {
        return item.id === entry.id ? entry : item;
      });
    } else {
      var entryNo = nextCounter.entry + 1;
      nextCounter = Object.assign({}, nextCounter, { entry: entryNo });
      entry = {
        id: uid("e"),
        number: entryNo,
        customerId: customer.id,
        customerNumber: customer.number,
        customerName: customer.name,
        phone: customer.phone,
        company: customer.company || "",
        date: date,
        items: items,
        itemsTotal: amount,
        paid: paid,
        carried: 0,
        total: amount,
        remaining: round2(amount - paid),
        kind: moneyOnly ? "credit" : items.length ? "sale" : "payment",
        creditAmount: creditExplicit,
        creditMode: draft.credit ? (moneyOnly ? "money" : "items") : null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      nextEntries = S.entries.concat([entry]);
    }

    var recomputed = recomputeSnapshots(nextEntries);
    var saved = recomputed.find(function (item) { return item.id === entry.id; }) || entry;
    var finalEntries = recomputed;

    /* Credit: exactly one amount is added for this entry. */
    var credit = null;
    if (draft.credit && !isEdit) {
      var creditAmount = creditExplicit > 0 ? creditExplicit : round2(saved.remaining);
      if (creditAmount > 0) {
        var mode = items.length === 0 ? "money" : "items";
        credit = {
          id: uid("cr"),
          customerId: customer.id,
          customerNumber: customer.number,
          name: customer.name,
          phone: customer.phone || "",
          date: date,
          amount: creditAmount,
          mode: mode,
          reason: reason,
          entryId: saved.id,
          createdAt: Date.now(),
        };
        saved = Object.assign({}, saved, { creditAmount: creditAmount, creditMode: mode });
        finalEntries = recomputed.map(function (item) {
          return item.id === saved.id ? saved : item;
        });
        S.credits = S.credits.concat([credit]);
      }
    }

    S.customers = nextCustomers;
    S.counter = nextCounter;
    S.entries = finalEntries;
    persist();

    return { entry: saved, customer: customer, credit: credit };
  }

  function deleteEntry(id) {
    var linked = S.credits.filter(function (item) { return item.entryId === id; });
    if (linked.length) {
      var customer = S.customers.find(function (item) { return item.id === linked[0].customerId; });
      if (customer) {
        var others = round2(
          S.credits
            .filter(function (item) {
              return item.customerId === customer.id && item.entryId !== id;
            })
            .reduce(function (sum, item) { return sum + (item.amount || 0); }, 0)
        );
        var paidTotal = paymentsForCustomer(customer.id);
        if (round2(others) < paidTotal) {
          return { ok: false, message: NEGATIVE_PENDING_MESSAGE };
        }
      }
      S.credits = S.credits.filter(function (item) { return item.entryId !== id; });
    }
    S.entries = recomputeSnapshots(
      S.entries.filter(function (entry) { return entry.id !== id; })
    );
    persist();
    return { ok: true };
  }

  function receivePayment(customerId, amount, date) {
    var value = round2(toNumber(amount));
    var pending = pendingForCustomer(customerId);

    if (!(value > 0)) return { ok: false, message: "Enter an amount greater than zero." };
    if (value > pending) {
      return { ok: false, message: "Amount cannot be more than " + formatMoney(pending) + " pending." };
    }
    if (!date) return { ok: false, message: "Select the payment date." };

    S.creditPayments = S.creditPayments.concat([
      { id: uid("cp"), customerId: customerId, date: date, amount: value, createdAt: Date.now() },
    ]);
    persist();

    var pendingAfter = round2(pending - value);
    return { ok: true, cleared: pendingAfter === 0, pendingAfter: pendingAfter };
  }

  function updateCredit(id, patch) {
    var credit = S.credits.find(function (item) { return item.id === id; });
    if (!credit) return { ok: false, message: "This credit entry no longer exists." };
    var value = round2(toNumber(patch.amount));
    if (!(value > 0)) {
      return { ok: false, message: "Credit amount must be greater than zero." };
    }
    if (!patch.date) return { ok: false, message: "Select the credit date." };

    var others = round2(
      S.credits
        .filter(function (item) { return item.customerId === credit.customerId && item.id !== id; })
        .reduce(function (sum, item) { return sum + (item.amount || 0); }, 0)
    );
    var paidTotal = paymentsForCustomer(credit.customerId);
    if (round2(others + value) < paidTotal) {
      return { ok: false, message: NEGATIVE_PENDING_MESSAGE };
    }

    var reason =
      patch.reason !== undefined
        ? String(patch.reason).trim().replace(/\s+/g, " ")
        : undefined;

    S.credits = S.credits.map(function (item) {
      if (item.id !== id) return item;
      var next = Object.assign({}, item, { amount: value, date: patch.date, updatedAt: Date.now() });
      if (reason !== undefined) next.reason = reason;
      return next;
    });

    if (credit.entryId) {
      S.entries = S.entries.map(function (entry) {
        if (entry.id !== credit.entryId) return entry;
        var next = Object.assign({}, entry, { creditAmount: value, updatedAt: Date.now() });
        if (credit.mode === "money") next.date = patch.date;
        return next;
      });
    }
    persist();
    var pendingAfter = round2(Math.max(0, others + value - paidTotal));
    return { ok: true, cleared: pendingAfter === 0, pendingAfter: pendingAfter };
  }

  function deleteCredit(id) {
    var credit = S.credits.find(function (item) { return item.id === id; });
    if (!credit) return { ok: false, message: "This credit entry no longer exists." };

    var others = round2(
      S.credits
        .filter(function (item) { return item.customerId === credit.customerId && item.id !== id; })
        .reduce(function (sum, item) { return sum + (item.amount || 0); }, 0)
    );
    var paidTotal = paymentsForCustomer(credit.customerId);
    if (others < paidTotal) {
      return { ok: false, message: NEGATIVE_PENDING_MESSAGE };
    }

    S.credits = S.credits.filter(function (item) { return item.id !== id; });
    if (credit.entryId) {
      var target = S.entries.find(function (entry) { return entry.id === credit.entryId; });
      if (target) {
        if (credit.mode === "money") {
          S.entries = recomputeSnapshots(
            S.entries.filter(function (entry) { return entry.id !== credit.entryId; })
          );
        } else {
          S.entries = recomputeSnapshots(
            S.entries.map(function (entry) {
              if (entry.id !== credit.entryId) return entry;
              return Object.assign({}, entry, { creditAmount: 0, creditMode: null, updatedAt: Date.now() });
            })
          );
        }
      }
    }
    persist();
    var pendingAfter = round2(Math.max(0, others - paidTotal));
    return { ok: true, cleared: pendingAfter === 0, pendingAfter: pendingAfter };
  }

  function updatePayment(id, patch) {
    var payment = S.creditPayments.find(function (item) { return item.id === id; });
    if (!payment) return { ok: false, message: "This payment no longer exists." };
    var value = round2(toNumber(patch.amount));
    if (!(value > 0)) return { ok: false, message: "Enter an amount greater than zero." };
    if (!patch.date) return { ok: false, message: "Select the payment date." };

    var creditsTotal = round2(
      S.credits
        .filter(function (item) { return item.customerId === payment.customerId; })
        .reduce(function (sum, item) { return sum + (item.amount || 0); }, 0)
    );
    var otherPayments = round2(
      S.creditPayments
        .filter(function (item) {
          return item.customerId === payment.customerId && item.id !== id;
        })
        .reduce(function (sum, item) { return sum + (item.amount || 0); }, 0)
    );
    if (creditsTotal < round2(otherPayments + value)) {
      return { ok: false, message: NEGATIVE_PENDING_MESSAGE };
    }

    S.creditPayments = S.creditPayments.map(function (item) {
      if (item.id !== id) return item;
      return Object.assign({}, item, { amount: value, date: patch.date, updatedAt: Date.now() });
    });
    persist();
    var pendingAfter = round2(Math.max(0, creditsTotal - otherPayments - value));
    return { ok: true, cleared: pendingAfter === 0, pendingAfter: pendingAfter };
  }

  function deletePayment(id) {
    var payment = S.creditPayments.find(function (item) { return item.id === id; });
    if (!payment) return { ok: false, message: "This payment no longer exists." };

    var creditsTotal = round2(
      S.credits
        .filter(function (item) { return item.customerId === payment.customerId; })
        .reduce(function (sum, item) { return sum + (item.amount || 0); }, 0)
    );
    var otherPayments = round2(
      S.creditPayments
        .filter(function (item) {
          return item.customerId === payment.customerId && item.id !== id;
        })
        .reduce(function (sum, item) { return sum + (item.amount || 0); }, 0)
    );

    S.creditPayments = S.creditPayments.filter(function (item) { return item.id !== id; });
    persist();
    var pendingAfter = round2(Math.max(0, creditsTotal - otherPayments));
    return { ok: true, cleared: pendingAfter === 0, pendingAfter: pendingAfter };
  }

  function restore(payload) {
    if (!isValidBackup(payload)) {
      return { ok: false, message: "That file is not a ZAIN TRADING backup." };
    }
    importEverything(payload);
    S.settings = loadSettings();
    S.customers = loadList(KEYS.customers);
    S.entries = loadList(KEYS.entries);
    S.credits = loadList(KEYS.credits);
    S.creditPayments = loadList(KEYS.creditPayments);
    S.counter = loadCounter();
    return {
      ok: true,
      message:
        "Backup restored - " +
        (payload.customers || []).length +
        " customers, " +
        (payload.entries || []).length +
        " entries.",
    };
  }

  Z.S = S;
  Z.emptyForm = emptyForm;
  Z.persist = persist;
  Z.login = login;
  Z.logout = logout;
  Z.setStayLoggedIn = setStayLoggedIn;
  Z.changePassword = changePassword;
  Z.getCustomer = getCustomer;
  Z.creditPendingMap = creditPendingMap;
  Z.pendingForCustomer = pendingForCustomer;
  Z.paymentsForCustomer = paymentsForCustomer;
  Z.totalPendingCredit = totalPendingCredit;
  Z.saveEntry = saveEntry;
  Z.deleteEntry = deleteEntry;
  Z.receivePayment = receivePayment;
  Z.updateCredit = updateCredit;
  Z.deleteCredit = deleteCredit;
  Z.updatePayment = updatePayment;
  Z.deletePayment = deletePayment;
  Z.restore = restore;
  Z.loadSettings = loadSettings;
  Z.reloadState = function () {
    S.settings = loadSettings();
    S.customers = loadList(KEYS.customers);
    S.entries = loadList(KEYS.entries);
    S.credits = loadList(KEYS.credits);
    S.creditPayments = loadList(KEYS.creditPayments);
    S.counter = loadCounter();
  };
})();

/* ============================================================
   6. Toasts, animated numbers, focus + scroll helpers
   ============================================================ */
(function () {
  "use strict";
  var Z = window.__ZT;
  var S = Z.S;

  function pushToast(tone, message, title) {
    var toast = {
      id: Z.uid("t"),
      tone: tone || "success",
      title: title || "",
      message: message || "",
      duration: 2400,
    };
    var duplicate = S.toasts.find(function (item) {
      return item.tone === toast.tone && item.message === toast.message && item.title === toast.title;
    });
    if (duplicate) return;
    /* keep at most two visible, oldest falls off */
    S.toasts = S.toasts.slice(-1).concat([toast]);
    renderToastRoot();
    setTimeout(function () {
      S.toasts = S.toasts.filter(function (item) { return item.id !== toast.id; });
      renderToastRoot();
    }, toast.duration);
  }

  var toast = {
    success: function (message, title) { pushToast("success", message, title); },
    error: function (message, title) { pushToast("error", message, title); },
    info: function (message, title) { pushToast("info", message, title); },
  };

  function renderToastRoot() {
    var root = document.getElementById("toast-root");
    if (!root) return;
    if (!S.toasts.length) {
      root.innerHTML = "";
      return;
    }
    root.innerHTML =
      '<div class="toast-stack">' +
      S.toasts
        .map(function (t) {
          var deep = t.tone === "error";
          var icon = t.tone === "success" ? "checkCircle" : t.tone === "error" ? "alertCircle" : "info";
          return (
            '<div class="toast' + (deep ? " toast--deep" : "") + '" role="status" aria-live="polite">' +
            '<div class="toast__row">' +
            '<span class="toast__icon">' + Z.ic(icon, 16, 2.3) + "</span>" +
            '<span class="toast__main">' +
            (t.title ? '<span class="toast__title">' + Z.esc(t.title) + "</span>" : "") +
            '<span class="toast__msg">' + Z.esc(t.message) + "</span>" +
            "</span>" +
            '<button type="button" class="toast__close" aria-label="Dismiss notification" data-act="toast-dismiss" data-id="' +
            t.id +
            '">' + Z.ic("x", 15, 2.3) + "</button>" +
            "</div></div>"
          );
        })
        .join("") +
      "</div>";
  }

  /* Count smoothly to the new value (0.35s), like the original app. */
  var NUM_DURATION = 350;

  function animateNumbers(root) {
    var nodes = root.querySelectorAll("[data-num]");
    nodes.forEach(function (node) {
      var key = node.getAttribute("data-num");
      var target = Number(node.getAttribute("data-value") || "0");
      var format = node.getAttribute("data-format") === "money"
        ? Z.formatMoney
        : function (n) { return String(Math.round(n)); };
      var prev = S.numCache[key];
      S.numCache[key] = target;
      if (prev === undefined || prev === target || !isFinite(prev)) {
        node.textContent = format(target);
        return;
      }
      var start = performance.now();
      function step(now) {
        var t = Math.min(1, (now - start) / NUM_DURATION);
        /* ease-out cubic */
        var eased = 1 - Math.pow(1 - t, 3);
        var value = prev + (target - prev) * eased;
        node.textContent = format(t === 1 ? target : value);
        if (t < 1 && node.isConnected) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    });
  }

  /* Remember which field had focus so full re-renders keep the caret. */
  function rememberFocus() {
    var el = document.activeElement;
    if (el && el.dataset && el.dataset.fk) {
      S.focusKey = el.dataset.fk;
      try {
        S.focusStart = el.selectionStart;
        S.focusEnd = el.selectionEnd;
      } catch (err) { /* not a text input */ }
    } else {
      S.focusKey = null;
    }
  }

  function restoreFocus(doc) {
    if (!S.focusKey) return;
    var el = (doc || document).querySelector('[data-fk="' + S.focusKey + '"]');
    if (!el) return;
    el.focus({ preventScroll: true });
    if (S.focusStart != null && el.setSelectionRange) {
      try {
        el.setSelectionRange(S.focusStart, S.focusEnd);
      } catch (err) { /* date inputs etc. */ }
    }
    S.focusKey = null;
  }

  function scrollState() {
    var scrollers = document.querySelectorAll(".overlay__scroll");
    var scroller = scrollers[scrollers.length - 1];
    return {
      y: window.scrollY,
      top: scroller ? scroller.scrollTop : null,
      key: scroller ? scroller.getAttribute("data-scroll-key") : null,
    };
  }

  function restoreScroll(state) {
    if (!state) return;
    window.scrollTo(0, state.y || 0);
    if (state.key != null) {
      var scroller = document.querySelector('[data-scroll-key="' + state.key + '"]');
      if (scroller && state.top != null) scroller.scrollTop = state.top;
    }
  }

  Z.toast = toast;
  Z.renderToastRoot = renderToastRoot;
  Z.animateNumbers = animateNumbers;
  Z.rememberFocus = rememberFocus;
  Z.restoreFocus = restoreFocus;
  Z.scrollState = scrollState;
  Z.restoreScroll = restoreScroll;
})();

/* ============================================================
   7. Shared UI fragments
   ============================================================ */
(function () {
  "use strict";
  var Z = window.__ZT;
  var S = Z.S;

  function fieldMsg(error, hint) {
    if (error) {
      return (
        '<p class="field__msg field__msg--error" id="' +
        (arguments[2] || "field-msg") +
        '">' + Z.ic("alertCircle", 13, 2.4) + "<span>" + Z.esc(error) + "</span></p>"
      );
    }
    if (hint) {
      return '<p class="field__msg field__msg--hint">' + Z.esc(hint) + "</p>";
    }
    return "";
  }

  function emptyState(icon, title, message, actionHtml, cls) {
    return (
      '<div class="empty ' + (cls || "") + '">' +
      '<span class="empty__icon">' + Z.ic(icon, 24, 1.9) + "</span>" +
      "<span>" +
      '<span class="empty__title">' + Z.esc(title) + "</span>" +
      '<span class="empty__msg">' + Z.esc(message) + "</span>" +
      "</span>" +
      (actionHtml || "") +
      "</div>"
    );
  }

  function sectionHead(icon, title, asideHtml) {
    return (
      '<div class="section-head">' +
      '<span class="section-head__icon">' + Z.ic(icon, 14, 2.2) + "</span>" +
      '<span class="section-head__title">' + Z.esc(title) + "</span>" +
      (asideHtml ? '<span class="section-head__aside tnum">' + asideHtml + "</span>" : "") +
      "</div>"
    );
  }

  function statTile(icon, label, value) {
    return (
      '<div class="stat-tile">' +
      '<span class="stat-tile__label">' + Z.ic(icon, 12, 2.3) + Z.esc(label) + "</span>" +
      '<span class="stat-tile__value tnum">' + value + "</span>" +
      "</div>"
    );
  }

  Z.ui = { fieldMsg: fieldMsg, emptyState: emptyState, sectionHead: sectionHead, statTile: statTile };
})();

/* ============================================================
   8. Login screen
   ============================================================ */
(function () {
  "use strict";
  var Z = window.__ZT;
  var S = Z.S;

  function loginScreen() {
    var L = S.login;
    var shake = L.shake ? " shake" : "";
    L.shake = false;
    var errUser = L.errors.username;
    var errPass = L.errors.password;

    return (
      '<div class="login">' +
      '<span class="login__glow login__glow--tr" aria-hidden="true"></span>' +
      '<span class="login__glow login__glow--bl" aria-hidden="true"></span>' +
      '<div class="login__center">' +
      '<div class="login__brand">' +
      Z.logoMark(76, 22) +
      "<h1>Zain Trading</h1>" +
      "<p>Customer Ledger</p>" +
      "</div>" +
      '<div class="card login-card' + shake + '">' +
      "<h2>Sign In</h2>" +
      '<p class="login-card__sub">Enter your details to open the khata.</p>' +
      '<form class="login-form" data-form="login" novalidate>' +
      '<div class="field">' +
      '<div class="field__top"><label class="field__label" for="f-username">Username<span class="field__req">*</span></label></div>' +
      '<div class="input-wrap">' +
      '<span class="input-icon">' + Z.ic("user", 15, 2.2) + "</span>" +
      '<input class="input input--icon' + (errUser ? " input--error" : "") +
      '" id="f-username" name="username" type="text" value="' + Z.esc(L.username) +
      '" placeholder="Your username" autocomplete="username" maxlength="40" ' +
      'data-fk="login.username" data-model="login.username" />' +
      "</div>" +
      (errUser ? Z.ui.fieldMsg(errUser, null, "login-user-err") : "") +
      "</div>" +
      '<div class="field">' +
      '<div class="field__top"><label class="field__label" for="f-password">Password<span class="field__req">*</span></label></div>' +
      '<div class="input-wrap">' +
      '<span class="input-icon">' + Z.ic("lock", 15, 2.2) + "</span>" +
      '<input class="input input--icon' + (errPass ? " input--error" : "") +
      '" id="f-password" name="password" type="password" value="' + Z.esc(L.password) +
      '" placeholder="Your password" autocomplete="current-password" maxlength="40" ' +
      'data-fk="login.password" data-model="login.password" />' +
      "</div>" +
      (errPass ? Z.ui.fieldMsg(errPass, null, "login-pass-err") : "") +
      "</div>" +
      (L.formError
        ? '<p class="notice" role="alert" id="login-error">' + Z.ic("alertCircle", 15, 2.3) +
          "<span>" + Z.esc(L.formError) + "</span></p>"
        : "") +
      '<button type="submit" class="btn btn--strong btn--full">' + Z.ic("login", 17, 2.2) + "Login</button>" +
      "</form>" +
      '<div class="login-note">' + Z.ic("shield", 15, 2.2) +
      "<p style=\"margin:0\">You stay signed in on this device, so the khata opens straight away next time.</p></div>" +
      "</div>" +
      "</div>" +
      '<p class="login__foot">ZAIN TRADING - all records are stored on this device only.</p>' +
      "</div>"
    );
  }

  Z.loginScreen = loginScreen;
})();

/* ============================================================
   9. App shell: header, bottom nav, router
   ========================================================== */
(function () {
  "use strict";
  var Z = window.__ZT;
  var S = Z.S;

  var TITLES = {
    khata: "ZAIN TRADING - KHATA",
    customers: "ZAIN TRADING - CUSTOMERS",
    credit: "ZAIN TRADING - CREDIT",
    settings: "ZAIN TRADING - SETTINGS",
  };

  var TABS = [
    { key: "khata", label: "Khata", icon: "notebook" },
    { key: "customers", label: "Customers", icon: "users" },
    { key: "credit", label: "Credit", icon: "credit" },
    { key: "settings", label: "Settings", icon: "gear" },
  ];

  function profileMenu() {
    if (!S.menuOpen) return "";
    var stayLoggedIn = S.settings.stayLoggedIn !== false;
    var username = (S.session && S.session.username) || S.settings.username || "Signed in";
    return (
      '<div class="menu" role="menu">' +
      '<div class="menu__user">' +
      '<span class="menu__avatar">' + Z.ic("userCircle", 20, 2) + "</span>" +
      "<span>" +
      '<span class="menu__name">' + Z.esc(username) + "</span>" +
      '<span class="menu__cap">Signed in on this device</span>' +
      "</span></div>" +
      '<div class="menu__stay">' +
      "<span>" +
      '<span class="menu__stay-title">' + Z.ic("shield", 14, 2.2) + "Stay Logged In</span>" +
      '<span class="menu__stay-cap">Skip the login screen and open the khata directly.</span>' +
      "</span>" +
      '<button type="button" role="switch" aria-checked="' + (stayLoggedIn ? "true" : "false") +
      '" aria-label="Stay logged in" class="switch" data-act="stay-toggle">' +
      '<span class="switch__track"></span><span class="switch__on"></span><span class="switch__thumb"></span>' +
      "</button>" +
      "</div>" +
      '<div class="rule" style="margin:4px 0"></div>' +
      '<button type="button" class="btn btn--quiet btn--sm btn--full" style="min-height:44px" data-act="logout-click">' +
      Z.ic("logout", 15, 2.2) + "Log Out</button>" +
      "</div>"
    );
  }

  function header() {
    return (
      '<header class="header no-print">' +
      '<div class="header__inner">' +
      Z.logoMark(28, 9) +
      '<h1 class="header__title">' + Z.esc(TITLES[S.tab] || TITLES.khata) + "</h1>" +
      '<div class="menu-wrap">' +
      '<button type="button" class="icon-btn' + (S.menuOpen ? "" : " icon-btn--default") +
      '" aria-label="Profile and account" aria-haspopup="menu" aria-expanded="' +
      (S.menuOpen ? "true" : "false") + '" data-act="menu-toggle">' + Z.ic("user", 18, 2.2) + "</button>" +
      profileMenu() +
      "</div></div></header>"
    );
  }

  function nav() {
    return (
      '<nav class="nav no-print" aria-label="Main"><div class="nav__inner">' +
      TABS.map(function (tab) {
        var active = tab.key === S.tab;
        return (
          '<button type="button" class="nav__btn" data-act="tab" data-tab="' + tab.key + '"' +
          (active ? ' aria-current="page"' : "") + ">" +
          Z.ic(tab.icon, 19, active ? 2.4 : 2) +
          "<span>" + tab.label + "</span></button>"
        );
      }).join("") +
      "</div></nav>"
    );
  }

  function screenHtml() {
    if (S.tab === "khata") return Z.khataScreen();
    if (S.tab === "customers") return Z.customersScreen();
    if (S.tab === "credit") return Z.creditScreen();
    return Z.settingsScreen();
  }

  function workspace() {
    var animate = S.tabAnimate;
    S.tabAnimate = false;
    return (
      '<div class="app">' +
      header() +
      '<main class="main" id="screen-wrap">' +
      '<div id="screen" class="' + (animate ? "screen-enter" : "") + '">' +
      screenHtml() +
      "</div></main>" +
      nav() +
      "</div>"
    );
  }

  Z.TITLES = TITLES;
  Z.header = header;
  Z.nav = nav;
  Z.workspace = workspace;
})();

/* ============================================================
   10. Khata screen + form
   ============================================================ */
(function () {
  "use strict";
  var Z = window.__ZT;
  var S = Z.S;
  var ui = Z.ui;
  var esc = Z.esc;
  var ic = Z.ic;
  var fmt = Z.formatMoney;

  /* ------------- derived helpers ------------- */
  function lineSubtotal(item) {
    return Z.round2(Z.toNumber(item.qty) * Z.toNumber(item.price));
  }

  function newCtx() {
    return {
      mode: "new",
      form: S.khata.form,
      errors: S.khata.errors,
      nameFocused: S.khata.nameFocused,
    };
  }

  function formDerived(ctx) {
    ctx = ctx || newCtx();
    var isEdit = ctx.mode === "edit";
    var f = ctx.form;
    var matched = isEdit
      ? ctx.locked || null
      : Z.findCustomer(S.customers, f.name, f.phone);
    var carried = isEdit
      ? Z.round2((ctx.entry && ctx.entry.carried) || 0)
      : matched
        ? Z.balanceOf(S.entries, matched.id)
        : 0;
    var itemsValue = Z.round2(
      f.items.reduce(function (sum, item) { return sum + lineSubtotal(item); }, 0)
    );
    var totalValue = Z.round2(carried + itemsValue);
    var paidValue = Z.round2(Z.toNumber(f.paid));
    var remainingValue = Z.round2(totalValue - paidValue);
    var usedRows = f.items.filter(function (item) {
      return item.desc.trim() || Z.toNumber(item.qty) || Z.toNumber(item.price);
    });
    var creditRaw = String(f.creditAmount == null ? "" : f.creditAmount).trim();
    var creditAmountValue = Z.round2(Z.toNumber(f.creditAmount));
    var moneyOnly = Boolean(f.credit) && creditAmountValue > 0 && usedRows.length === 0;
    var suggestions = [];
    var query = f.name.trim();
    if (!isEdit && ctx.nameFocused && query) {
      suggestions = Z.searchCustomers(S.customers, query)
        .filter(function (c) { return !matched || c.id !== matched.id; })
        .slice(0, 4);
    }
    return {
      isEdit: isEdit,
      ctx: ctx,
      matched: matched,
      carried: Z.round2(carried),
      itemsValue: itemsValue,
      totalValue: totalValue,
      paidValue: paidValue,
      remainingValue: remainingValue,
      usedRows: usedRows,
      creditRaw: creditRaw,
      creditAmountValue: creditAmountValue,
      moneyOnly: moneyOnly,
      suggestions: suggestions,
      customerNumber: matched
        ? matched.number
        : isEdit
          ? (ctx.entry && ctx.entry.customerNumber) || 0
          : S.counter.customer + 1,
      rows: f.items.length,
    };
  }

  function validateKhata(ctx) {
    ctx = ctx || newCtx();
    var f = ctx.form;
    var d = formDerived(ctx);
    var errors = {};
    var name = f.name.trim();

    if (!name) errors.name = "Customer name is required.";
    else if (name.length < 2) errors.name = "Please enter the full customer name.";

    if (f.company.length > 80) {
      errors.company = "Company name cannot be more than 80 characters.";
    }
    if (f.credit && f.reason.length > 150) {
      errors.reason = "Reason cannot be more than 150 characters.";
    }
    if (!f.date) errors.date = "Select the entry date.";

    if (f.credit) {
      if (d.creditRaw && !(d.creditAmountValue > 0)) {
        errors.creditAmount = "Credit amount must be greater than zero.";
      } else if (!d.creditRaw && !d.usedRows.length) {
        errors.creditAmount = "Enter a credit amount, or add items to credit the unpaid balance.";
      } else if (!d.creditRaw && d.usedRows.length && d.remainingValue <= 0) {
        errors.creditAmount = "The unpaid balance must be greater than 0 to save as credit.";
      }
    }

    if (!d.usedRows.length) {
      var creditCovers = Boolean(f.credit) && d.creditAmountValue > 0;
      var payingExistingBalance = Z.round2(Z.toNumber(f.paid)) > 0 && d.matched && d.carried > 0;
      if (!creditCovers && !payingExistingBalance) {
        errors.items = "Add at least one item, or record an amount paid against an existing balance.";
      }
    }

    var rowErrors = {};
    f.items.forEach(function (item) {
      var used = item.desc.trim() || Z.toNumber(item.qty) || Z.toNumber(item.price);
      if (!used) return;
      var row = {};
      if (!item.desc.trim()) row.desc = "Description is required.";
      if (!Z.toNumber(item.qty)) row.qty = "Enter a quantity.";
      if (!Z.toNumber(item.price)) row.price = "Enter a price.";
      if (Object.keys(row).length) rowErrors[item.id] = row;
    });
    if (Object.keys(rowErrors).length) errors.rows = rowErrors;

    var paid = d.moneyOnly ? 0 : Z.round2(Z.toNumber(f.paid));
    if (paid < 0) errors.paid = "Amount paid cannot be negative.";
    else if (paid > d.totalValue) {
      errors.paid = "Amount paid cannot be more than " + fmt(d.totalValue) + ".";
    }
    return errors;
  }

  function hasKhataErrors(errors) {
    return Boolean(
      errors.name || errors.company || errors.date || errors.paid ||
      errors.items || errors.creditAmount || errors.reason ||
      (errors.rows && Object.keys(errors.rows).length)
    );
  }

  /* ------------- field builders ------------- */
  function fieldError(path, message) {
    if (!message) return "";
    return (
      '<p class="field__msg field__msg--error" id="err-' + esc(path) + '">' +
      ic("alertCircle", 13, 2.4) + "<span>" + esc(message) + "</span></p>"
    );
  }

  function textInput(opts) {
    var id = opts.id;
    var err = opts.error;
    return (
      '<div class="field' + (opts.className ? " " + opts.className : "") + '">' +
      '<div class="field__top">' +
      '<label class="field__label" for="' + id + '">' + esc(opts.label) +
      (opts.required ? '<span class="field__req">*</span>' : "") + "</label>" +
      (opts.aside || "") +
      "</div>" +
      '<div class="input-wrap">' +
      (opts.icon ? '<span class="input-icon">' + ic(opts.icon, 15, 2.2) + "</span>" : "") +
      (opts.prefix ? '<span class="input-prefix tnum">' + esc(opts.prefix) + "</span>" : "") +
      '<input class="input' + (opts.icon ? " input--icon" : "") + (opts.prefix ? " input--prefix" : "") +
      (err ? " input--error" : "") + (opts.inputClass ? " " + opts.inputClass : "") +
      '" id="' + id + '" type="' + (opts.type || "text") + '"' +
      (opts.inputMode ? ' inputmode="' + opts.inputMode + '"' : "") +
      (opts.maxLength ? ' maxlength="' + opts.maxLength + '"' : "") +
      (opts.placeholder ? ' placeholder="' + esc(opts.placeholder) + '"' : "") +
      ' value="' + esc(opts.value == null ? "" : opts.value) + '"' +
      (opts.autoComplete ? ' autocomplete="' + opts.autoComplete + '"' : ' autocomplete="off"') +
      (opts.readOnly ? " readonly" : "") +
      (opts.testid ? ' data-testid="' + opts.testid + '"' : "") +
      ' data-fk="' + esc(opts.fk) + '" data-model="' + esc(opts.model) + '"' +
      " />" +
      "</div>" +
      (err ? fieldError(opts.model, err) : opts.hint ? '<p class="field__msg field__msg--hint">' + esc(opts.hint) + "</p>" : "") +
      "</div>"
    );
  }

  function staticField(label, value, hint, testid) {
    return (
      '<div class="field">' +
      '<div class="field__top"><span class="field__label">' + esc(label) + "</span></div>" +
      '<div class="static-field">' +
      '<span class="static-field__value tnum' + (testid ? "" : "") + '"' +
      (testid ? ' data-testid="' + testid + '"' : "") + ">" + esc(value) + "</span>" +
      "</div>" +
      (hint ? '<p class="field__msg field__msg--hint">' + esc(hint) + "</p>" : "") +
      "</div>"
    );
  }

  function switchBtn(checked, act, label) {
    return (
      '<button type="button" role="switch" aria-checked="' + (checked ? "true" : "false") +
      '" aria-label="' + esc(label) + '" class="switch" data-act="' + act + '">' +
      '<span class="switch__track"></span><span class="switch__on"></span><span class="switch__thumb"></span>' +
      "</button>"
    );
  }

  function suggestInner(d) {
    if (!d.suggestions.length) return "";
    return (
      '<div class="suggest" role="listbox">' +
      d.suggestions
        .map(function (c) {
          return (
            '<button type="button" class="suggest__row" data-act="suggest" data-id="' + c.id + '" data-fk="khata.name">' +
            '<span class="suggest__num tnum">' + c.number + "</span>" +
            '<span class="suggest__main"><span class="suggest__name">' + esc(c.name) + "</span>" +
            '<span class="suggest__phone">' + esc(c.phone || "No phone number") + "</span></span>" +
            '<span class="suggest__bal tnum">' + fmt(Z.balanceOf(S.entries, c.id)) + "</span>" +
            "</button>"
          );
        })
        .join("") +
      "</div>"
    );
  }

  function suggestionsHtml(d) {
    return '<div id="suggest-slot">' + suggestInner(d) + "</div>";
  }

  function matchedInner(d) {
    if (!d.matched) return "";
    return (
      '<div class="matched">' +
      '<span class="matched__icon">' + ic("hash", 16, 2.3) + "</span>" +
      '<span class="matched__main">' +
      '<span class="matched__title">Existing customer #' + d.matched.number + "</span>" +
      '<span class="matched__sub">Previous balance <span class="matched__bal tnum">' + fmt(d.carried) + "</span></span>" +
      "</span>" +
      '<button type="button" class="icon-btn icon-btn--sm" aria-label="View history of ' + esc(d.matched.name) +
      '" data-act="open-detail" data-id="' + d.matched.id + '">' + ic("edit", 15, 2.2) + "</button>" +
      "</div>"
    );
  }

  function matchedBanner(d) {
    return '<div id="matched-slot">' + matchedInner(d) + "</div>";
  }

  function itemRowHtml(item, index, total, ctx) {
    ctx = ctx || newCtx();
    var MP = ctx.mode === "edit" ? "edit." : "khata.";
    var rowErrors = (ctx.errors.rows || {})[item.id] || {};
    var subtotal = lineSubtotal(item);
    return (
      '<div class="item-row" data-row="' + esc(item.id) + '">' +
      '<div class="item-row__head">' +
      '<span class="item-row__num tnum">' + (index + 1) + "</span>" +
      '<span class="item-row__cap">Item description</span>' +
      '<button type="button" class="icon-btn icon-btn--sm"' +
      (total === 1 ? " disabled" : "") +
      ' aria-label="' + (total === 1 ? "At least one item row is required" : "Remove item " + (index + 1)) +
      '" data-act="remove-row" data-id="' + esc(item.id) + '">' + ic("trash", 15, 2.2) + "</button>" +
      "</div>" +
      '<div class="field">' +
      '<label class="sr-only" for="f-item-desc-' + esc(item.id) + '">Item description</label>' +
      '<div class="input-wrap">' +
      '<input class="input' + (rowErrors.desc ? " input--error" : "") +
      '" id="f-item-desc-' + esc(item.id) + '" type="text" value="' + esc(item.desc) +
      '" placeholder="Item name or description" autocomplete="off" maxlength="70"' +
      ' data-fk="' + MP + 'items.' + esc(item.id) + '.desc" data-model="' + MP + 'items.' + esc(item.id) + '.desc" />' +
      "</div>" +
      (rowErrors.desc ? fieldError(MP + "items." + item.id + ".desc", rowErrors.desc) : "") +
      "</div>" +
      '<div class="grid-2">' +
      textInput({
        id: "f-item-qty-" + item.id,
        label: "Quantity",
        value: item.qty,
        placeholder: "0",
        inputMode: "decimal",
        error: rowErrors.qty,
        model: MP + "items." + item.id + ".qty",
        fk: MP + "items." + item.id + ".qty",
      }) +
      textInput({
        id: "f-item-price-" + item.id,
        label: "Price per Unit (Rs)",
        value: item.price,
        placeholder: "0",
        inputMode: "decimal",
        error: rowErrors.price,
        model: MP + "items." + item.id + ".price",
        fk: MP + "items." + item.id + ".price",
      }) +
      "</div>" +
      '<div class="subtotal-row">' +
      '<span class="subtotal-row__label">Subtotal</span>' +
      '<span class="subtotal-row__value tnum" data-testid="item-subtotal-' + index + '" data-num="sub.' +
      esc(item.id) + '" data-value="' + subtotal + '" data-format="money">' + fmt(subtotal) + "</span>" +
      "</div>" +
      "</div>"
    );
  }

  function creditBlockHtml(d, ctx) {
    ctx = ctx || newCtx();
    var f = ctx.form;
    if (!f.credit) return "";
    var hint =
      d.creditAmountValue > 0
        ? fmt(d.creditAmountValue) + " will be added to pending credit."
        : d.remainingValue > 0
          ? fmt(d.remainingValue) + " will be saved as pending credit."
          : "Nothing pending to credit right now.";
    var hintTone =
      d.creditAmountValue > 0 || d.remainingValue > 0 ? " credit-hint--on" : "";
    return (
      '<div class="credit-block">' +
      textInput({
        id: "f-credit-amount",
        label: "Credit Amount",
        value: f.creditAmount,
        placeholder: "0",
        prefix: "Rs",
        inputMode: "decimal",
        error: ctx.errors.creditAmount,
        hint: "Money given on credit. Items are optional.",
        model: "khata.creditAmount",
        fk: "khata.creditAmount",
      }) +
      '<div class="mt-3">' +
      textInput({
        id: "f-reason",
        label: "Reason",
        value: f.reason,
        placeholder: "Optional",
        maxLength: 150,
        error: ctx.errors.reason,
        hint: "Why the money is given - for your records.",
        model: "khata.reason",
        fk: "khata.reason",
      }) +
      "</div>" +
      '<p class="credit-hint' + hintTone + '" data-testid="credit-hint">' +
      ic("info", 13, 2.4) + "<span>" + esc(hint) + "</span></p>" +
      "</div>"
    );
  }

  function totalsCard(d, ctx) {
    ctx = ctx || newCtx();
    var f = ctx.form;
    var e = ctx.errors;
    var MP = ctx.mode === "edit" ? "edit." : "khata.";
    var rows = "";
    if (!d.moneyOnly) {
      rows +=
        '<div class="line-row"><span class="line-row__label">Items Total</span>' +
        '<span class="line-row__value tnum" data-testid="items-total" data-num="itemsTotal" data-value="' +
        d.itemsValue + '" data-format="money">' + fmt(d.itemsValue) + "</span></div>";
    }
    if (d.carried > 0 && !d.moneyOnly) {
      rows +=
        '<div class="line-row line-row--brand"><span class="line-row__label">Previous Balance</span>' +
        '<span class="line-row__value line-row__value--brand tnum">' + fmt(d.carried) + "</span></div>";
    }
    var totalShown = d.moneyOnly ? 0 : d.totalValue;
    var remainingShown = d.moneyOnly ? 0 : d.remainingValue;

    var paidField = "";
    if (!d.moneyOnly) {
      var payFull =
        d.totalValue > 0
          ? '<button type="button" class="chip' + (d.paidValue === d.totalValue ? " chip--on" : "") +
            '" data-act="pay-full" id="pay-full-chip">' + ic("banknote", 12, 2.4) + "Pay Full</button>"
          : "";
      paidField =
        '<div class="mt-4">' +
        textInput({
          id: "f-paid",
          label: "Amount Paid",
          value: f.paid,
          placeholder: "0",
          prefix: "Rs",
          inputMode: "decimal",
          error: e.paid,
          hint: "Enter 0 if nothing was paid today",
          model: MP + "paid",
          fk: MP + "paid",
          aside: payFull,
        }) +
        "</div>";
    }

    return (
      ui.sectionHead("wallet", "Totals") +
      '<div class="line-stack">' + rows + "</div>" +
      '<div class="total-row total-row--blue">' +
      '<span class="total-row__label">Total Balance</span>' +
      '<span class="total-row__value tnum' + (totalShown > 0 ? "" : " total-row__value--muted") +
      '" data-testid="total-balance" data-num="totalBalance" data-value="' + totalShown +
      '" data-format="money">' + fmt(totalShown) + "</span></div>" +
      paidField +
      '<div class="total-row mt-3">' +
      '<span class="total-row__label">Remaining Balance</span>' +
      '<span class="total-row__value tnum' + (remainingShown > 0 ? " total-row__value--brand" : " total-row__value--muted") +
      '" data-testid="remaining-balance" data-num="remaining" data-value="' + remainingShown +
      '" data-format="money">' + fmt(remainingShown) + "</span></div>" +
      (ctx.mode === "edit" ? "" : creditBlockHtml(d, ctx))
    );
  }

  function khataFormHtml(ctx) {
    ctx = ctx || newCtx();
    var isEdit = ctx.mode === "edit";
    var MP = isEdit ? "edit." : "khata.";
    var f = ctx.form;
    var e = ctx.errors;
    var d = formDerived(ctx);

    var useToday =
      !isEdit && f.date !== Z.todayISO()
        ? '<button type="button" class="chip chip--on" data-act="use-today" id="use-today">' +
          ic("calendar", 12, 2.4) + "Use today</button>"
        : "";

    var nameField =
      '<div class="field field--rel">' +
      '<div class="field__top"><label class="field__label" for="f-name">Customer Name<span class="field__req">*</span></label></div>' +
      '<div class="input-wrap">' +
      '<input class="input' + (e.name ? " input--error" : "") + (isEdit ? " input--locked" : "") +
      '" id="f-name" type="text" value="' + esc(f.name) + '" placeholder="Enter customer name" ' +
      'autocomplete="off" maxlength="60"' + (isEdit ? " readonly" : "") +
      ' data-fk="' + MP + 'name" data-model="' + MP + 'name" />' +
      "</div>" +
      (e.name ? fieldError(MP + "name", e.name) : "") +
      (isEdit ? "" : suggestionsHtml(d)) +
      "</div>";

    var creditToggle = isEdit
      ? ""
      : '<div class="credit-toggle">' +
      '<div class="credit-toggle__row">' +
      '<span class="credit-toggle__label">' + ic("credit", 16, 2.2) + "Credit</span>" +
      switchBtn(Boolean(f.credit), "toggle-credit", "Give credit as money or save the unpaid amount as credit") +
      "</div>" +
      '<p class="credit-toggle__cap">Give money on credit, or save the unpaid balance as credit for this customer.</p>' +
      "</div>";

    return (
      /* -------- Customer details -------- */
      '<div class="card">' +
      ui.sectionHead("user", "Customer Details") +
      nameField +
      '<div class="mt-4">' +
      textInput({
        id: "f-company",
        label: "Company Name",
        value: f.company,
        placeholder: "Optional",
        maxLength: 80,
        error: e.company,
        readOnly: isEdit,
        model: MP + "company",
        fk: MP + "company",
      }) +
      "</div>" +
      '<div class="grid-2 mt-4">' +
      textInput({
        id: "f-phone",
        label: "Phone Number",
        value: f.phone,
        placeholder: "Optional",
        type: "tel",
        inputMode: "tel",
        readOnly: isEdit,
        model: MP + "phone",
        fk: MP + "phone",
        inputClass: "tnum",
      }) +
      staticField("Customer Number", "#" + d.customerNumber,
        d.matched ? "Existing customer" : "Assigned automatically", "customer-number") +
      "</div>" +
      '<div class="mt-4">' +
      textInput({
        id: "f-date",
        label: "Date",
        value: f.date,
        type: "date",
        error: e.date,
        model: MP + "date",
        fk: MP + "date",
        aside: useToday,
      }) +
      "</div>" +
      (isEdit ? "" : matchedBanner(d)) +
      "</div>" +

      /* -------- Items -------- */
      '<div class="card">' +
      ui.sectionHead("edit", "Items",
        '<span id="rows-count">' + d.rows + (d.rows === 1 ? " row" : " rows") + "</span>") +
      (e.items ? '<p class="notice" id="items-notice">' + esc(e.items) + "</p>" : '<div id="items-notice-slot"></div>') +
      '<div class="item-list" id="item-list">' +
      f.items.map(function (item, index) {
        return itemRowHtml(item, index, f.items.length, ctx);
      }).join("") +
      "</div>" +
      '<button type="button" class="btn btn--soft btn--full btn--add-item" data-act="add-row">' +
      ic("plus", 17, 2.3) + "Add Item</button>" +
      "</div>" +

      /* -------- Totals + credit -------- */
      '<div class="card" id="totals-card">' +
      totalsCard(d, ctx) +
      creditToggle +
      "</div>"
    );
  }

  function khataActionBar() {
    return (
      '<div class="action-bar no-print" id="khata-bar">' +
      '<div class="action-bar__inner">' +
      '<button type="button" class="btn btn--soft" data-act="receipt-khata">' + ic("receipt", 16, 2.2) + "Receipt</button>" +
      '<button type="button" class="btn btn--strong" data-act="save-khata">' + ic("save", 16, 2.2) + "Save Khata</button>" +
      "</div></div>"
    );
  }

  function todayStripHtml() {
    var totals = Z.totalsFor(S.customers, S.entries);
    var count = totals.todaysCount;
    return (
      '<div class="today-strip">' +
      '<span class="today-strip__icon">' + ic("calendar", 17, 2.2) + "</span>" +
      '<span class="today-strip__main">' +
      '<span class="today-strip__date">' + esc(Z.formatDate(Z.todayISO())) + "</span>" +
      '<span class="today-strip__cap">' +
      (count === 0
        ? "No entries recorded yet today"
        : count + (count === 1 ? " entry" : " entries") + " recorded today") +
      "</span></span>" +
      '<span class="today-strip__right">' +
      '<span class="today-strip__amount tnum">' + fmt(totals.todaysAmount) + "</span>" +
      '<span class="today-strip__state">Billed</span>' +
      "</span></div>"
    );
  }

  function khataScreen() {
    return (
      '<div class="px-4 pt-4 pb-khata">' +
      todayStripHtml() +
      '<div class="space-y-4">' +
      khataFormHtml() +
      "</div>" +
      "</div>" +
      khataActionBar()
    );
  }

  /* ------------- live patching (no full re-render while typing) ------------- */
  function setNode(id, html) {
    var node = document.getElementById(id);
    if (node) node.innerHTML = html;
  }

  function setText(id, text) {
    var node = document.getElementById(id);
    if (node) node.textContent = text;
  }

  function clearFieldError(path) {
    if (!S.khata.errors[path]) return;
    delete S.khata.errors[path];
    var node = document.getElementById("err-" + path);
    if (node) node.remove();
    var input = document.querySelector('[data-model="' + path + '"]');
    if (input) input.classList.remove("input--error");
  }

  function patchKhata() {
    if (S.tab !== "khata") return;
    patchForm(newCtx(), document);
  }

  function patchForm(ctx, root) {
    ctx = ctx || newCtx();
    root = root || document;
    var isEdit = ctx.mode === "edit";
    var f = ctx.form;
    var d = formDerived(ctx);
    var q = function (sel) { return root.querySelector(sel); };
    var setTextRoot = function (id, text) {
      var node = root.querySelector("#" + id);
      if (node) node.textContent = text;
    };
    if (isEdit) {
      patchDerivedNodes(ctx, root, d, q, setTextRoot);
      return;
    }

    /* suggestions dropdown */
    setNode("suggest-slot", suggestInner(d));

    /* matched banner */
    setNode("matched-slot", matchedInner(d));

    /* customer number + hint */
    var cn = document.querySelector('[data-testid="customer-number"]');
    if (cn) cn.textContent = "#" + d.customerNumber;
    var cnHint = cn && cn.parentElement && cn.parentElement.nextElementSibling;
    if (cnHint && cnHint.classList.contains("field__msg--hint")) {
      cnHint.textContent = d.matched ? "Existing customer" : "Assigned automatically";
    }

    /* use today chip */
    var dateField = document.getElementById("f-date");
    if (dateField) {
      var top = dateField.closest(".field").querySelector(".field__top");
      var existing = top.querySelector("#use-today");
      if (f.date !== Z.todayISO() && !existing) {
        top.insertAdjacentHTML("beforeend",
          '<button type="button" class="chip chip--on" data-act="use-today" id="use-today">' +
          ic("calendar", 12, 2.4) + "Use today</button>");
      } else if (f.date === Z.todayISO() && existing) {
        existing.remove();
      }
    }

    /* company pre-fill from the matched customer (never overwrites typed text) */
    if (!isEdit && d.matched && d.matched.company && !f.company.trim()) {
      f.company = d.matched.company;
      var companyInput = document.getElementById("f-company");
      if (companyInput) companyInput.value = f.company;
    }

    patchDerivedNodes(ctx, root, d, q, setTextRoot);
  }

  function patchDerivedNodes(ctx, root, d, q, setTextRoot) {
    var f = ctx.form;
    /* row subtotals + rows count */
    f.items.forEach(function (item, index) {
      var node = q('[data-testid="item-subtotal-' + index + '"]');
      if (!node) return;
      var sub = lineSubtotal(item);
      node.setAttribute("data-value", String(sub));
      node.textContent = fmt(sub);
      S.numCache["sub." + item.id] = sub;
    });
    setTextRoot("rows-count", d.rows + (d.rows === 1 ? " row" : " rows"));

    /* totals */
    var totalShown = d.moneyOnly ? 0 : d.totalValue;
    var remainingShown = d.moneyOnly ? 0 : d.remainingValue;
    var itemsTotalNode = q('[data-testid="items-total"]');
    if (itemsTotalNode) {
      itemsTotalNode.setAttribute("data-value", String(d.itemsValue));
      itemsTotalNode.textContent = fmt(d.itemsValue);
      S.numCache.itemsTotal = d.itemsValue;
    }
    var totalNode = q('[data-testid="total-balance"]');
    if (totalNode) {
      totalNode.setAttribute("data-value", String(totalShown));
      totalNode.textContent = fmt(totalShown);
      totalNode.classList.toggle("total-row__value--muted", !(totalShown > 0));
      S.numCache.totalBalance = totalShown;
    }
    var remainNode = q('[data-testid="remaining-balance"]');
    if (remainNode) {
      remainNode.setAttribute("data-value", String(remainingShown));
      remainNode.textContent = fmt(remainingShown);
      remainNode.classList.toggle("total-row__value--brand", remainingShown > 0);
      remainNode.classList.toggle("total-row__value--muted", !(remainingShown > 0));
      S.numCache.remaining = remainingShown;
    }

    /* pay full chip */
    var chip = q("#pay-full-chip");
    if (chip) {
      chip.classList.toggle("chip--on", d.paidValue === d.totalValue && d.totalValue > 0);
    }

    /* credit hint */
    var hintNode = q('[data-testid="credit-hint"] span');
    if (hintNode) {
      var text =
        d.creditAmountValue > 0
          ? fmt(d.creditAmountValue) + " will be added to pending credit."
          : d.remainingValue > 0
            ? fmt(d.remainingValue) + " will be saved as pending credit."
            : "Nothing pending to credit right now.";
      hintNode.textContent = text;
      var wrapper = hintNode.closest("[data-testid]");
      if (wrapper) {
        wrapper.classList.toggle(
          "credit-hint--on",
          d.creditAmountValue > 0 || d.remainingValue > 0
        );
      }
    }
  }

  /* ------------- khata actions ------------- */
  function resetForm() {
    S.khata.form = Z.emptyForm();
    S.khata.errors = {};
    S.khata.saved = false;
  }

  function toastSaveErrors() {
    Z.toast.error("Please fix the highlighted fields before saving.", "Check the form");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleSaveKhata() {
    var errors = validateKhata();
    S.khata.errors = errors;
    if (hasKhataErrors(errors)) {
      Z.render();
      toastSaveErrors();
      return;
    }
    var f = S.khata.form;
    var result = Z.saveEntry({
      id: undefined,
      customerId: undefined,
      name: f.name,
      phone: f.phone,
      date: f.date,
      items: f.items,
      paid: f.paid,
      credit: Boolean(f.credit),
      creditAmount: f.credit ? f.creditAmount : "",
      reason: f.credit ? f.reason : "",
      company: f.company,
    });
    if (!result) {
      Z.toast.error("That entry could not be saved. Please try again.", "Save failed");
      return;
    }
    var number = result.customer.number;
    S.khata.saved = true;
    Z.success = {
      title: "Khata Saved",
      message: result.entry.customerName + " - customer #" + number,
    };
    Z.toast.success(result.entry.customerName + " saved as customer #" + number + ".", "Khata saved");
    if (result.credit) {
      Z.toast.success(
        fmt(result.credit.amount) + " added to pending credit for " + result.entry.customerName + ".",
        "Credit saved"
      );
    }
    Z.render();
    setTimeout(function () {
      S.khata.saved = false;
      if (Z.success && Z.success.title === "Khata Saved") {
        Z.success = null;
        resetForm();
        window.scrollTo({ top: 0, behavior: "smooth" });
        Z.render();
      }
    }, 1100);
  }

  function draftForReceipt() {
    var f = S.khata.form;
    var d = formDerived();
    var items = Z.normalizeItems(f.items);
    var amount = Z.itemsTotal(items);
    var creditAmount = f.credit
      ? d.creditAmountValue > 0
        ? d.creditAmountValue
        : Z.round2(d.carried + amount - Z.round2(Z.toNumber(f.paid)))
      : 0;
    var creditMode = creditAmount > 0 ? (items.length ? "items" : "money") : null;
    return {
      id: "draft-" + Date.now(),
      number: S.entries.length + 1,
      customerId: d.matched ? d.matched.id : "draft",
      customerNumber: d.customerNumber,
      customerName: f.name.trim(),
      phone: f.phone.trim() || (d.matched ? d.matched.phone : "") || "",
      company: f.company,
      date: f.date,
      items: items,
      itemsTotal: amount,
      carried: d.carried,
      total: Z.round2(d.carried + amount),
      paid: d.moneyOnly ? 0 : Z.round2(Z.toNumber(f.paid)),
      remaining: Z.round2(d.carried + amount - (d.moneyOnly ? 0 : Z.round2(Z.toNumber(f.paid)))),
      kind: creditMode === "money" ? "credit" : items.length ? "sale" : "payment",
      creditAmount: creditAmount,
      creditMode: creditMode,
      reason: f.reason,
      draft: true,
    };
  }

  function handleReceiptKhata() {
    var errors = validateKhata();
    S.khata.errors = errors;
    if (hasKhataErrors(errors)) {
      Z.render();
      Z.toast.error("Complete the highlighted fields to generate a receipt.", "Receipt not ready");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    Z.openOverlay({ type: "receipt", entry: draftForReceipt() });
  }

  Z.khataScreen = khataScreen;
  Z.khataFormHtml = khataFormHtml;
  Z.patchKhata = patchKhata;
  Z.patchForm = patchForm;
  Z.newCtx = newCtx;
  Z.validateKhata = validateKhata;
  Z.hasKhataErrors = hasKhataErrors;
  Z.formDerived = formDerived;
  Z.handleSaveKhata = handleSaveKhata;
  Z.handleReceiptKhata = handleReceiptKhata;
  Z.resetForm = resetForm;
  Z.switchBtn = switchBtn;
  Z.textInput = textInput;
  Z.staticField = staticField;
  Z.fieldError = fieldError;
})();

/* ============================================================
   11. Customers screen
   ============================================================ */
(function () {
  "use strict";
  var Z = window.__ZT;
  var S = Z.S;
  var ui = Z.ui;
  var esc = Z.esc;
  var ic = Z.ic;
  var fmt = Z.formatMoney;

  function summaryCard(icon, label, value, caption) {
    return (
      '<div class="card summary-card">' +
      '<span class="summary-card__label">' + ic(icon, 13, 2.3) + esc(label) + "</span>" +
      '<span class="summary-card__value tnum">' + value + "</span>" +
      '<span class="summary-card__caption">' + esc(caption) + "</span>" +
      "</div>"
    );
  }

  function customersListHtml() {
    var entries = S.entries;
    var balances = {};
    var counts = {};
    entries.forEach(function (entry) {
      balances[entry.customerId] = Z.round2(
        (balances[entry.customerId] || 0) + (entry.itemsTotal - entry.paid)
      );
      counts[entry.customerId] = (counts[entry.customerId] || 0) + 1;
    });

    var rows = Z.searchCustomers(S.customers, S.query.customers).map(function (customer) {
      return {
        customer: customer,
        balance: Z.round2(balances[customer.id] || 0),
        count: counts[customer.id] || 0,
      };
    });
    if (S.filter === "due") {
      rows = rows.filter(function (row) { return row.balance > 0; });
    }
    rows.sort(function (a, b) { return a.customer.number - b.customer.number; });

    var hasData = S.customers.length > 0;
    var noResults = hasData && rows.length === 0;
    var html = "";

    if (noResults) {
      html +=
        '<div class="card">' +
        ui.emptyState("search", "No matching customers",
          "Try a different name, phone number or customer number.",
          '<button type="button" class="btn btn--soft btn--sm" data-act="clear-customers">' +
          ic("x", 14, 2.2) + "Clear search</button>") +
        "</div>";
    }
    if (!hasData) {
      html +=
        '<div class="card">' +
        ui.emptyState("users", "No customers yet",
          "Save your first khata entry and the customer will appear here automatically.",
          '<button type="button" class="btn btn--strong btn--sm" data-act="tab" data-tab="khata">' +
          ic("plusCircle", 14, 2.2) + "Open Khata</button>") +
        "</div>";
    }
    if (rows.length) {
      html +=
        '<ul class="row-list">' +
        rows
          .map(function (row) {
            var c = row.customer;
            var due = row.balance > 0;
            return (
              '<li class="list-none"><button type="button" class="card row-card" data-act="open-detail" data-id="' +
              c.id + '">' +
              '<span class="row-card__num tnum">' + c.number + "</span>" +
              '<span class="row-card__main">' +
              '<span class="row-card__name">' + esc(c.name) + "</span>" +
              (c.company ? '<span class="row-card__company">' + esc(c.company) + "</span>" : "") +
              '<span class="row-card__meta tnum">' + esc(c.phone || "No phone number") +
              " · " + row.count + (row.count === 1 ? " entry" : " entries") + "</span>" +
              "</span>" +
              '<span class="row-card__right">' +
              '<span class="row-card__amount tnum' + (due ? " row-card__amount--due" : "") + '">' +
              fmt(row.balance) + "</span>" +
              '<span class="row-card__state">' + (due ? "Balance" : "Settled") + "</span>" +
              "</span>" +
              '<span class="row-card__chev">' + ic("chevronRight", 16, 2.2) + "</span>" +
              "</button></li>"
            );
          })
          .join("") +
        "</ul>";
    }
    return html;
  }

  function customersScreen() {
    var totals = Z.totalsFor(S.customers, S.entries);
    var balances = {};
    S.entries.forEach(function (entry) {
      balances[entry.customerId] = Z.round2(
        (balances[entry.customerId] || 0) + (entry.itemsTotal - entry.paid)
      );
    });
    var dueCount = S.customers.filter(function (c) {
      return (balances[c.id] || 0) > 0;
    }).length;
    var hasData = S.customers.length > 0;
    var query = S.query.customers;

    return (
      '<div class="px-4 pt-4 pb-90">' +
      '<div class="summary-grid">' +
      summaryCard("wallet", "Outstanding",
        '<span data-num="outstanding" data-value="' + totals.outstanding + '" data-format="money">' +
        fmt(totals.outstanding) + "</span>",
        dueCount + (dueCount === 1 ? " has" : " have") + " a balance") +
      summaryCard("notebook", "Today",
        '<span data-num="todayCount" data-value="' + totals.todaysCount + '">' +
        totals.todaysCount + "</span>",
        fmt(totals.todaysAmount) + " billed today") +
      "</div>" +
      (hasData
        ? '<div class="search-wrap">' +
          '<span class="search-icon">' + ic("search", 17, 2.2) + "</span>" +
          '<input class="input input--search" type="text" value="' + esc(query) +
          '" placeholder="Search name, phone or number" aria-label="Search customers" autocomplete="off"' +
          ' data-fk="q.customers" data-model="q.customers" />' +
          (query
            ? '<button type="button" class="search-clear" aria-label="Clear search" data-act="clear-customers">' +
              ic("x", 15, 2.3) + "</button>"
            : "") +
          "</div>" +
          '<div class="chip-row">' +
          '<button type="button" class="chip' + (S.filter === "all" ? " chip--on" : "") +
          '" data-act="filter" data-filter="all">All (' + S.customers.length + ")</button>" +
          '<button type="button" class="chip' + (S.filter === "due" ? " chip--on" : "") +
          '" data-act="filter" data-filter="due">With balance (' + dueCount + ")</button>" +
          "</div>"
        : "") +
      '<div id="customers-list">' + customersListHtml() + "</div>" +
      "</div>"
    );
  }

  function patchCustomers() {
    if (S.tab !== "customers") return;
    var list = document.getElementById("customers-list");
    if (list) list.innerHTML = customersListHtml();

    var wrap = document.querySelector(".search-wrap");
    if (wrap) {
      var input = wrap.querySelector("input");
      var clear = wrap.querySelector(".search-clear");
      if (S.query.customers && !clear) {
        wrap.insertAdjacentHTML("beforeend",
          '<button type="button" class="search-clear" aria-label="Clear search" data-act="clear-customers">' +
          ic("x", 15, 2.3) + "</button>");
      } else if (!S.query.customers && clear) {
        clear.remove();
      }
      if (input && input.value !== S.query.customers) input.value = S.query.customers;
    }
  }

  Z.customersScreen = customersScreen;
  Z.patchCustomers = patchCustomers;
})();

/* ============================================================
   12. Pending Credit screen + charts
   ============================================================ */
(function () {
  "use strict";
  var Z = window.__ZT;
  var S = Z.S;
  var ui = Z.ui;
  var esc = Z.esc;
  var ic = Z.ic;
  var fmt = Z.formatMoney;
  var SERIES_CREDIT = "#4F7098";
  var SERIES_PAYMENT = "#AFC4DA";

  function sumInRange(list, start, end) {
    return Z.round2(
      list.reduce(function (sum, item) {
        var d = String(item.date || "");
        return d >= start && d <= end ? sum + (item.amount || 0) : sum;
      }, 0)
    );
  }

  /* Buckets straight from the saved records: 7 daily, 6 x 5-day, 6 months. */
  function buildBuckets(period, credits, payments) {
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var iso = function (d) {
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" +
        String(d.getDate()).padStart(2, "0");
    };

    if (period === "6m") {
      var outM = [];
      for (var m = 5; m >= 0; m -= 1) {
        var first = new Date(today.getFullYear(), today.getMonth() - m, 1);
        var last = new Date(today.getFullYear(), today.getMonth() - m + 1, 0);
        outM.push({
          key: iso(first),
          label: Z.MONTHS[first.getMonth()],
          credit: sumInRange(credits, iso(first), iso(last)),
          payment: sumInRange(payments, iso(first), iso(last)),
        });
      }
      return outM;
    }

    var count = period === "7d" ? 7 : 6;
    var size = period === "7d" ? 1 : 5;
    var dayMs = 86400000;
    var out = [];
    for (var i = count - 1; i >= 0; i -= 1) {
      var end = new Date(today.getTime() - i * size * dayMs);
      var start = new Date(end.getTime() - (size - 1) * dayMs);
      out.push({
        key: iso(start),
        label: start.getDate() + " " + Z.MONTHS[start.getMonth()],
        credit: sumInRange(credits, iso(start), iso(end)),
        payment: sumInRange(payments, iso(start), iso(end)),
      });
    }
    return out;
  }

  function creditRows() {
    var list = [];
    var pendingMap = Z.creditPendingMap();
    pendingMap.forEach(function (pending, customerId) {
      if (pending <= 0) return;
      var customer = Z.getCustomer(customerId);
      var snapshot = Z.credits ? null : null;
      var snapList = S.credits.slice().reverse().filter(function (item) {
        return item.customerId === customerId;
      });
      snapshot = snapList[0] || null;
      list.push({
        customerId: customerId,
        number: customer ? customer.number : snapshot ? snapshot.customerNumber : 0,
        name: customer ? customer.name : snapshot ? snapshot.name : "",
        company: customer ? customer.company || "" : "",
        phone: customer ? customer.phone : snapshot ? snapshot.phone : "",
        pending: Z.round2(pending),
      });
    });
    list.sort(function (a, b) {
      return b.pending - a.pending || a.number - b.number;
    });
    return list;
  }

  function byCustomerChartHtml(rows) {
    var max = Math.max.apply(null, rows.map(function (r) { return r.pending; }).concat([1]));
    return (
      '<ul class="bars">' +
      rows
        .map(function (row, index) {
          var pct = Math.max(8, Math.round((row.pending / max) * 100));
          var label = row.name + " · " + fmt(row.pending);
          return (
            '<li><div class="bar-row" role="button" tabindex="0" data-act="chart-select" data-label="' +
            esc(label) + '" aria-label="' + esc(label) + '">' +
            '<span class="bar-row__label">' +
            '<span class="bar-row__name">' + esc(row.name) + "</span>" +
            (row.company ? '<span class="bar-row__company">' + esc(row.company) + "</span>" : "") +
            "</span>" +
            '<span class="bar-row__track"><span class="bar-row__fill" style="width:' + pct +
            "%;background:" + SERIES_CREDIT + ';animation-delay:' + (0.05 + index * 0.04) + 's"></span></span>' +
            '<span class="bar-row__value tnum">' + fmt(row.pending) + "</span>" +
            "</div></li>"
          );
        })
        .join("") +
      "</ul>"
    );
  }

  function overTimeChartHtml(buckets) {
    var W = 300, H = 158, chartTop = 16, baseline = 126;
    var chartH = baseline - chartTop;
    var labelY = 144, padX = 6;
    var values = [];
    buckets.forEach(function (b) { values.push(b.credit, b.payment); });
    var maxV = Math.max.apply(null, values.concat([1]));
    var n = buckets.length;
    var groupW = (W - padX * 2) / n;
    var barW = Math.min(16, Math.max(8, groupW * 0.3));
    var y = function (v) { return baseline - (v / maxV) * (chartH - 6); };

    var bars = buckets
      .map(function (b, i) {
        var gx = padX + i * groupW + groupW / 2;
        var x1 = gx - barW - 1.5;
        var x2 = gx + 1.5;
        var hCredit = b.credit > 0 ? Math.max(3, baseline - y(b.credit)) : 0;
        var hPay = b.payment > 0 ? Math.max(3, baseline - y(b.payment)) : 0;
        var creditLabel = b.label + ", Credit Given: " + fmt(b.credit);
        var payLabel = b.label + ", Payments Received: " + fmt(b.payment);
        return (
          "<g>" +
          '<rect class="bar-grow" x="' + x1 + '" y="' + (baseline - hCredit) + '" width="' + barW +
          '" height="' + hCredit + '" rx="2.5" fill="' + SERIES_CREDIT +
          '" style="animation-delay:' + i * 0.04 + 's"></rect>' +
          '<rect class="bar-grow" x="' + x2 + '" y="' + (baseline - hPay) + '" width="' + barW +
          '" height="' + hPay + '" rx="2.5" fill="' + SERIES_PAYMENT +
          '" style="animation-delay:' + (0.05 + i * 0.04) + 's"></rect>' +
          '<rect x="' + (x1 - 4) + '" y="' + (chartTop - 10) + '" width="' + (barW + 7) +
          '" height="' + (baseline - chartTop + 10) + '" fill="transparent" class="chart-hit" ' +
          'role="button" aria-label="' + esc(creditLabel) + '" data-act="chart-hit" data-label="' +
          esc(b.label + " · Credit Given: " + fmt(b.credit)) + '"></rect>' +
          '<rect x="' + (x2 - 3) + '" y="' + (chartTop - 10) + '" width="' + (barW + 7) +
          '" height="' + (baseline - chartTop + 10) + '" fill="transparent" class="chart-hit" ' +
          'role="button" aria-label="' + esc(payLabel) + '" data-act="chart-hit" data-label="' +
          esc(b.label + " · Payments Received: " + fmt(b.payment)) + '"></rect>' +
          '<text x="' + gx + '" y="' + labelY + '" text-anchor="middle" font-size="9" ' +
          'font-weight="600" fill="var(--ink-400)">' + esc(b.label) + "</text>" +
          "</g>"
        );
      })
      .join("");

    return (
      '<div class="chart-wrap">' +
      '<svg viewBox="0 0 ' + W + " " + H + '" class="chart-svg" role="img" ' +
      'aria-label="Credit given and payments received over time">' +
      '<line x1="' + padX + '" y1="' + y(maxV) + '" x2="' + (W - padX) + '" y2="' + y(maxV) +
      '" stroke="var(--line)" stroke-dasharray="4 4" stroke-width="1"></line>' +
      '<text x="' + padX + '" y="' + (y(maxV) - 5) + '" font-size="9" font-weight="600" ' +
      'fill="var(--ink-300)">' + esc(fmt(maxV)) + "</text>" +
      '<line x1="' + padX + '" y1="' + baseline + '" x2="' + (W - padX) + '" y2="' + baseline +
      '" stroke="var(--line)" stroke-width="1.5"></line>' +
      bars +
      "</svg>" +
      '<div class="chart-legend">' +
      '<span><i style="background:' + SERIES_CREDIT + '"></i>Credit Given</span>' +
      '<span><i style="background:' + SERIES_PAYMENT + '"></i>Payments Received</span>' +
      "</div></div>"
    );
  }

  function chartPanelHtml() {
    var view = S.chart.view;
    var period = S.chart.period;
    var rows = creditRows();
    var chartRows = rows.slice(0, 10);
    var hasCredit = S.credits.length > 0;
    var noChartData = S.credits.length === 0 && S.creditPayments.length === 0;

    if (noChartData) {
      return (
        '<div class="chart-empty">' +
        ui.emptyState("barChart", "No credit data yet",
          "Credit you give and payments you receive will show up here.", "", "py-4") +
        "</div>"
      );
    }

    var html = '<div class="chip-row chip-row--chart">' +
      '<button type="button" class="chip' + (view === "customer" ? " chip--on" : "") +
      '" data-act="chart-view" data-view="customer">By Customer</button>' +
      '<button type="button" class="chip' + (view === "time" ? " chip--on" : "") +
      '" data-act="chart-view" data-view="time">Over Time</button>' +
      "</div>";

    if (S.chart.selection) {
      html +=
        '<p class="chart-selection" data-testid="chart-selection">' +
        esc(S.chart.selection) + "</p>";
    }

    if (view === "customer") {
      html += chartRows.length
        ? byCustomerChartHtml(chartRows)
        : '<p class="chart-none">' + ic("checkCircle", 14, 2.3) +
          "No pending credit to chart right now.</p>";
    } else {
      html +=
        '<div class="chip-row chip-row--periods">' +
        ["7d", "30d", "6m"].map(function (key) {
          var label = key === "7d" ? "7 Days" : key === "30d" ? "30 Days" : "6 Months";
          return (
            '<button type="button" class="chip' + (period === key ? " chip--on" : "") +
            '" data-act="chart-period" data-period="' + key + '">' + label + "</button>"
          );
        }).join("") +
        "</div>";
      html += overTimeChartHtml(buildBuckets(period, S.credits, S.creditPayments));
    }
    return html;
  }

  function creditListHtml() {
    var rows = creditRows();
    var hasCredit = S.credits.length > 0;
    var allCleared = hasCredit && rows.length === 0;
    var visible = Z.searchCustomers(rows, S.query.credit);
    var noResults = rows.length > 0 && visible.length === 0;
    var html = "";

    if (!hasCredit) {
      html +=
        '<div class="card">' +
        ui.emptyState("credit", "No pending credit yet",
          "Save a khata with the Credit option and the unpaid amount will appear here.",
          '<button type="button" class="btn btn--strong btn--sm" data-act="tab" data-tab="khata">' +
          ic("plusCircle", 14, 2.2) + "Open Khata</button>") +
        "</div>";
    }
    if (allCleared) {
      html +=
        '<div class="card">' +
        ui.emptyState("checkCircle", "All credit is cleared",
          "Every credit amount has been received in full. New credit will appear here.") +
        "</div>";
    }
    if (noResults) {
      html +=
        '<div class="card">' +
        ui.emptyState("search", "No matching customers",
          "Try a different name, phone number or customer number.",
          '<button type="button" class="btn btn--soft btn--sm" data-act="clear-credit">' +
          ic("x", 14, 2.2) + "Clear search</button>") +
        "</div>";
    }
    if (visible.length) {
      html +=
        '<ul class="row-list">' +
        visible
          .map(function (row) {
            return (
              '<li class="list-none"><button type="button" class="card row-card" data-act="open-history" data-id="' +
              row.customerId + '">' +
              '<span class="row-card__num tnum">' + row.number + "</span>" +
              '<span class="row-card__main">' +
              '<span class="row-card__name">' + esc(row.name) + "</span>" +
              (row.company ? '<span class="row-card__company">' + esc(row.company) + "</span>" : "") +
              '<span class="row-card__meta tnum">' + esc(row.phone || "No phone number") + "</span>" +
              "</span>" +
              '<span class="row-card__right">' +
              '<span class="row-card__amount row-card__amount--due tnum">' + fmt(row.pending) + "</span>" +
              '<span class="row-card__state">Pending</span>' +
              "</span>" +
              '<span class="row-card__chev">' + ic("chevronRight", 16, 2.2) + "</span>" +
              "</button></li>"
            );
          })
          .join("") +
        "</ul>";
    }
    return html;
  }

  function creditScreen() {
    var rows = creditRows();
    var total = Z.totalPendingCredit();
    var hasCredit = S.credits.length > 0;
    var query = S.query.credit;

    return (
      '<div class="px-4 pt-4 pb-90">' +
      '<div class="card overview-card">' +
      '<span class="overview-card__label">' + ic("barChart", 13, 2.3) + "Credit Overview</span>" +
      '<span class="overview-card__value tnum" data-testid="total-pending-credit" data-num="totalPending" data-value="' +
      total + '" data-format="money">' + fmt(total) + "</span>" +
      '<span class="overview-card__caption">' +
      (rows.length
        ? rows.length + (rows.length === 1 ? " customer" : " customers") + " with pending credit"
        : "No customers with pending credit") +
      "</span>" +
      '<div class="overview-card__chart" id="chart-panel">' + chartPanelHtml() + "</div>" +
      "</div>" +
      (hasCredit
        ? '<div class="search-wrap">' +
          '<span class="search-icon">' + ic("search", 17, 2.2) + "</span>" +
          '<input class="input input--search" type="text" value="' + esc(query) +
          '" placeholder="Search name, phone or number" aria-label="Search pending credit" autocomplete="off"' +
          ' data-fk="q.credit" data-model="q.credit" />' +
          (query
            ? '<button type="button" class="search-clear" aria-label="Clear search" data-act="clear-credit">' +
              ic("x", 15, 2.3) + "</button>"
            : "") +
          "</div>"
        : "") +
      '<div id="credit-list">' + creditListHtml() + "</div>" +
      "</div>"
    );
  }

  function patchCredit() {
    if (S.tab !== "credit") return;
    var panel = document.getElementById("chart-panel");
    if (panel) panel.innerHTML = chartPanelHtml();
    var list = document.getElementById("credit-list");
    if (list) list.innerHTML = creditListHtml();

    var wrap = document.querySelector(".search-wrap");
    if (wrap) {
      var clear = wrap.querySelector(".search-clear");
      if (S.query.credit && !clear) {
        wrap.insertAdjacentHTML("beforeend",
          '<button type="button" class="search-clear" aria-label="Clear search" data-act="clear-credit">' +
          ic("x", 15, 2.3) + "</button>");
      } else if (!S.query.credit && clear) {
        clear.remove();
      }
    }
  }

  Z.creditScreen = creditScreen;
  Z.patchCredit = patchCredit;
  Z.creditScreenChartHtml = chartPanelHtml;
  Z.creditListHtml = creditListHtml;
  Z.patchCreditList = function () {
    if (S.tab !== "credit") return;
    var list = document.getElementById("credit-list");
    if (list) list.innerHTML = creditListHtml();
    var wrap = document.querySelector(".search-wrap");
    if (wrap) {
      var input = wrap.querySelector("input");
      var clear = wrap.querySelector(".search-clear");
      if (S.query.credit && !clear) {
        wrap.insertAdjacentHTML("beforeend",
          '<button type="button" class="search-clear" aria-label="Clear search" data-act="clear-credit">' +
          ic("x", 15, 2.3) + "</button>");
      } else if (!S.query.credit && clear) {
        clear.remove();
      }
      if (input && input.value !== S.query.credit) input.value = S.query.credit;
    }
  };
  Z.buildBuckets = buildBuckets;
})();

/* ============================================================
   13. Settings screen
   ============================================================ */
(function () {
  "use strict";
  var Z = window.__ZT;
  var S = Z.S;
  var ui = Z.ui;
  var esc = Z.esc;
  var ic = Z.ic;

  function row(icon, title, caption, control) {
    return (
      '<div class="srow">' +
      '<span class="srow__icon">' + ic(icon, 15, 2.2) + "</span>" +
      '<span class="srow__main"><span class="srow__title">' + esc(title) + "</span>" +
      '<span class="srow__caption">' + esc(caption) + "</span></span>" +
      (control || "") +
      "</div>"
    );
  }

  function aboutRow(label, value) {
    return (
      '<div class="about-row"><span class="about-row__label">' + esc(label) +
      '</span><span class="about-row__value">' + esc(value) + "</span></div>"
    );
  }

  function settingsScreen() {
    var snapshot = Z.exportEverything();
    var sizeKb = Math.max(1, Math.round(JSON.stringify(snapshot).length / 1024));
    var username = (S.session && S.session.username) || S.settings.username;
    var stay = S.settings.stayLoggedIn !== false;
    var pw = S.settingsForm;
    var e = pw.errors;

    return (
      '<div class="px-4 pt-4 pb-90">' +
      /* Account */
      '<div class="card">' +
      ui.sectionHead("userCircle", "Account") +
      '<div class="account-box">' +
      '<span class="account-box__avatar">' + ic("userCircle", 22, 2) + "</span>" +
      '<span class="account-box__main"><span class="account-box__name">' + esc(username) + "</span>" +
      '<span class="account-box__cap">Signed in on this device</span></span>' +
      "</div>" +
      '<div class="srow-wrap">' +
      row("shield", "Stay Logged In", "Open the khata without signing in again.",
        Z.switchBtn(stay, "stay-toggle", "Stay logged in")) +
      "</div></div>" +

      /* Password */
      '<div class="card">' +
      ui.sectionHead("key", "Change Password") +
      Z.textInput({
        id: "f-pw-current", label: "Current Password", required: true,
        value: pw.current, placeholder: "Enter current password", type: "password",
        maxLength: 40, error: e.current, autoComplete: "current-password",
        model: "pw.current", fk: "pw.current",
      }) +
      '<div class="mt-4">' +
      Z.textInput({
        id: "f-pw-next", label: "New Password", required: true,
        value: pw.next, placeholder: "At least 4 characters", type: "password",
        maxLength: 40, error: e.next, autoComplete: "new-password",
        model: "pw.next", fk: "pw.next",
      }) +
      "</div>" +
      '<div class="mt-4">' +
      Z.textInput({
        id: "f-pw-confirm", label: "Confirm New Password", required: true,
        value: pw.confirm, placeholder: "Repeat the new password", type: "password",
        maxLength: 40, error: e.confirm, autoComplete: "new-password",
        model: "pw.confirm", fk: "pw.confirm",
      }) +
      "</div>" +
      '<button type="button" class="btn btn--strong btn--full mt-4" data-act="update-password">' +
      ic("save", 16, 2.2) + "Update Password</button>" +
      '<p class="hint-row">' + ic("info", 13, 2.3) +
      "<span>Passwords are never stored as plain text and are never shown on screen.</span></p>" +
      "</div>" +

      /* Data */
      '<div class="card">' +
      ui.sectionHead("database", "Data",
        '<span>' + S.customers.length + " customers · " + S.entries.length + " entries</span>") +
      row("download", "Backup Data", "Download a JSON copy · about " + sizeKb + " KB",
        '<button type="button" class="btn btn--soft btn--sm" data-act="backup">' +
        ic("download", 14, 2.2) + "Backup</button>") +
      '<div class="rule"></div>' +
      row("upload", "Restore Data", "Replace current records with a backup file",
        '<button type="button" class="btn btn--quiet btn--sm" data-act="restore-click">' +
        ic("upload", 14, 2.2) + "Restore</button>") +
      '<input type="file" id="restore-file" accept="application/json,.json" class="hidden" ' +
      'aria-hidden="true" tabindex="-1" />' +
      "</div>" +

      /* About */
      '<div class="card">' +
      ui.sectionHead("info", "About") +
      '<div class="about-stack">' +
      aboutRow("Application", "ZAIN TRADING - KHATA") +
      aboutRow("Version", "1.0.0") +
      aboutRow("Storage", "This device only") +
      aboutRow("Records", S.entries.length + " entries across " + S.customers.length + " customers") +
      "</div></div>" +

      '<button type="button" class="btn btn--quiet btn--full" data-act="logout-click">' +
      ic("logout", 16, 2.2) + "Log Out</button>" +
      '<p class="app-foot">ZAIN TRADING · customer ledger · version 1.0.0</p>' +
      "</div>"
    );
  }

  Z.settingsScreen = settingsScreen;
})();

/* ============================================================
   14. Overlays: Customer Detail, Credit History, Edit Entry, Receipt
   ============================================================ */
(function () {
  "use strict";
  var Z = window.__ZT;
  var S = Z.S;
  var ui = Z.ui;
  var esc = Z.esc;
  var ic = Z.ic;
  var fmt = Z.formatMoney;

  function remainingByCreditMap() {
    var map = new Map();
    var byCustomer = new Map();
    S.credits.forEach(function (item) {
      var list = byCustomer.get(item.customerId) || [];
      list.push(item);
      byCustomer.set(item.customerId, list);
    });
    byCustomer.forEach(function (list, customerId) {
      var left = Z.paymentsForCustomer(customerId);
      var ordered = list.slice().sort(function (a, b) {
        if (a.date !== b.date) return a.date < b.date ? -1 : 1;
        return (a.createdAt || 0) - (b.createdAt || 0);
      });
      ordered.forEach(function (item) {
        var take = Z.round2(Math.min(left, item.amount || 0));
        map.set(item.id, Z.round2((item.amount || 0) - take));
        left = Z.round2(left - take);
      });
    });
    return map;
  }

  function overlayShell(key, direction, inner) {
    return (
      '<div class="overlay overlay--' + direction + '" data-key="' + esc(key) + '">' + inner + "</div>"
    );
  }

  function overlayBar(title, subtitle, asideHtml) {
    return (
      '<div class="overlay__bar">' +
      '<button type="button" class="icon-btn" aria-label="Back" data-act="back">' +
      ic("arrowLeft", 19, 2.2) + "</button>" +
      '<div class="overlay__titles"><h2>' + esc(title) + "</h2>" +
      (subtitle ? "<p>" + esc(subtitle) + "</p>" : "") +
      "</div>" +
      (asideHtml || '<span class="overlay__aside"></span>') +
      "</div>"
    );
  }

  /* ---------------- Customer Detail ---------------- */
  function detailHtml(ov) {
    var customer = Z.getCustomer(ov.customerId);
    if (!customer) return overlayShell(ov.key, "right", overlayBar("Customer", null) + '<div class="overlay__scroll"></div>');
    var stats = Z.statsFor(S.entries, customer.id);
    var history = Z.newestFirst(
      S.entries.filter(function (e) { return e.customerId === customer.id; })
    );
    var due = stats.balance > 0;

    var historyHtml;
    if (!history.length) {
      historyHtml = ui.emptyState("notebook", "No entries yet",
        "Records saved from the khata screen will appear here in date order.");
    } else {
      historyHtml =
        '<ul class="entry-list">' +
        history
          .map(function (entry) {
            var sub;
            if (entry.kind === "credit") sub = "Credit given";
            else if (entry.kind === "payment") sub = "Payment recorded";
            else {
              var descs = entry.items
                .map(function (i) { return i.desc; })
                .filter(Boolean)
                .slice(0, 2)
                .join(", ");
              sub =
                entry.items.length + (entry.items.length === 1 ? " item" : " items") +
                " · " + descs + (entry.items.length > 2 ? " +" : "");
            }
            var band =
              entry.kind === "credit"
                ? '<div class="entry-band entry-band--credit">' +
                  '<span class="entry-band__left">Credit <span class="tnum">' +
                  fmt(entry.creditAmount || 0) + "</span></span>" +
                  '<span class="entry-band__right">Money only</span>' +
                  "</div>"
                : '<div class="entry-band">' +
                  '<span class="entry-band__left">Paid <span class="tnum">' + fmt(entry.paid) + "</span></span>" +
                  '<span class="entry-band__right">Due <span class="tnum' +
                  (entry.remaining > 0 ? " entry-band__due" : "") + '">' + fmt(entry.remaining) + "</span></span>" +
                  "</div>";
            return (
              '<li class="entry-card">' +
              '<div class="entry-card__head">' +
              '<span class="entry-card__main">' +
              '<span class="entry-card__date">' + esc(Z.relativeDay(entry.date)) + "</span>" +
              '<span class="entry-card__sub">' + esc(sub) + "</span>" +
              "</span>" +
              '<span class="entry-card__right">' +
              '<span class="entry-card__cap">Total</span>' +
              '<span class="entry-card__total tnum">' + fmt(entry.total) + "</span>" +
              "</span></div>" +
              band +
              '<div class="entry-actions">' +
              '<button type="button" class="btn btn--soft btn--xs" data-act="overlay-receipt" data-id="' +
              entry.id + '">' + ic("receipt", 14, 2.2) + "Receipt</button>" +
              '<button type="button" class="btn btn--soft btn--xs" data-act="overlay-edit" data-id="' +
              entry.id + '">' + ic("pencil", 14, 2.2) + "Edit</button>" +
              '<button type="button" class="btn btn--quiet btn--xs" data-act="overlay-delete-entry" data-id="' +
              entry.id + '">' + ic("trash", 14, 2.2) + "Delete</button>" +
              "</div></li>"
            );
          })
          .join("") +
        "</ul>";
    }

    var inner =
      overlayBar(customer.name, "Customer #" + customer.number,
        '<span class="overlay__aside"><button type="button" class="icon-btn" aria-label="New entry for ' +
        esc(customer.name) + '" data-act="new-entry" data-id="' + customer.id + '">' +
        ic("plusCircle", 19, 2.2) + "</button></span>") +
      '<div class="overlay__scroll" data-scroll-key="' + esc(ov.key) + '">' +
      '<div class="px-4 pb-6 pt-4">' +
      /* hero */
      '<div class="card hero">' +
      '<div class="hero__row"><span class="hero__main">' +
      '<span class="hero__cap">Current Balance</span>' +
      '<span class="hero__value tnum" data-num="detailBalance" data-value="' + stats.balance +
      '" data-format="money">' + fmt(stats.balance) + "</span></span>" +
      '<span class="hero__badge' + (due ? " hero__badge--due" : "") + '">' +
      (due ? "Amount due" : "Settled") + "</span></div>" +
      '<div class="stat-grid">' +
      ui.statTile("notebook", "Billed", fmt(stats.billed)) +
      ui.statTile("banknote", "Paid", fmt(stats.paid)) +
      ui.statTile("scroll", "Entries", String(stats.count)) +
      "</div></div>" +
      /* record */
      '<div class="card">' +
      ui.sectionHead("hash", "Customer Record") +
      '<div class="detail-rows">' +
      '<div class="detail-row"><span class="detail-row__label">' + ic("user", 13, 2.2) +
      "Name</span><span class=\"detail-row__value\">" + esc(customer.name) + "</span></div>" +
      '<div class="detail-row"><span class="detail-row__label">' + ic("phone", 13, 2.2) +
      "Phone</span><span class=\"detail-row__value" + (customer.phone ? "" : " detail-row__value--muted") +
      "\">" + esc(customer.phone || "Not provided") + "</span></div>" +
      '<div class="detail-row"><span class="detail-row__label">' + ic("hash", 13, 2.2) +
      "Customer Number</span><span class=\"detail-row__value tnum\">#" + customer.number + "</span></div>" +
      '<div class="detail-row"><span class="detail-row__label">' + ic("calendar", 13, 2.2) +
      "Last Entry</span><span class=\"detail-row__value" + (stats.lastDate ? "" : " detail-row__value--muted") +
      "\">" + esc(stats.lastDate ? Z.formatDate(stats.lastDate) : "No entries yet") + "</span></div>" +
      '<div class="detail-row"><span class="detail-row__label">' + ic("wallet", 13, 2.2) +
      "Total Entries</span><span class=\"detail-row__value tnum\">" + stats.count + "</span></div>" +
      "</div></div>" +
      /* history */
      '<div class="card card--flush">' +
      '<div class="card__pad">' +
      ui.sectionHead("scroll", "Entry History",
        '<span id="detail-count">' + history.length + " total</span>") +
      "</div>" +
      '<div class="card__pad card__pad--list">' + historyHtml + "</div>" +
      "</div>" +
      '<button type="button" class="card back-card" data-act="back">' +
      '<span class="back-card__icon">' + ic("chevronRight", 17, 2.3) + "</span>" +
      '<span class="back-card__main"><span class="back-card__title">Back to all customers</span>' +
      '<span class="back-card__sub">Search, filter and open another ledger</span></span>' +
      "</button>" +
      "</div></div>";

    return overlayShell(ov.key, "right", inner);
  }

  /* ---------------- Credit History ---------------- */
  function historyHtml(ov) {
    var customerId = ov.customerId;
    var customer = Z.getCustomer(customerId);
    var credits = S.credits
      .filter(function (item) { return item.customerId === customerId; })
      .sort(function (a, b) {
        if (a.date !== b.date) return a.date < b.date ? 1 : -1;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
    var payments = S.creditPayments
      .filter(function (item) { return item.customerId === customerId; })
      .sort(function (a, b) {
        if (a.date !== b.date) return a.date < b.date ? 1 : -1;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
    if (!customer && !credits.length && !payments.length) {
      return overlayShell(ov.key, "right", overlayBar("Credit", null) + '<div class="overlay__scroll"></div>');
    }
    var source = customer || credits[0];
    var number = customer ? customer.number : credits[0] ? credits[0].customerNumber : 0;
    var name = customer ? customer.name : credits[0] ? credits[0].name : "";
    var company = customer ? customer.company || "" : "";
    var pending = Z.pendingForCustomer(customerId);
    var credited = Z.round2(
      credits.reduce(function (sum, item) { return sum + item.amount; }, 0)
    );
    var received = Z.round2(
      payments.reduce(function (sum, item) { return sum + item.amount; }, 0)
    );
    var remMap = remainingByCreditMap();
    var rows = credits.map(function (item) {
      return Object.assign({}, item, {
        showRemaining: remMap.has(item.id)
          ? remMap.get(item.id)
          : Z.round2(item.remaining != null ? item.remaining : item.amount),
      });
    });

    var creditList;
    if (!credits.length) {
      creditList = ui.emptyState("credit", "No credit entries",
        "Credit saved from the khata screen will appear here in date order.");
    } else {
      creditList =
        '<ul class="entry-list">' +
        rows
          .map(function (item) {
            return (
              '<li class="entry-card" data-credit-id="' + item.id + '">' +
              '<div class="entry-card__head">' +
              '<span class="entry-card__main">' +
              '<span class="entry-card__date">' + esc(Z.relativeDay(item.date)) + "</span>" +
              '<span class="entry-card__sub">' + (item.mode === "money" ? "Money only" : "With items") + "</span>" +
              "</span>" +
              '<span class="entry-card__right">' +
              '<span class="entry-card__cap">Amount</span>' +
              '<span class="entry-card__total tnum">' + fmt(item.amount) + "</span>" +
              "</span></div>" +
              '<div class="entry-band">' +
              '<span class="entry-band__left">Pending <span class="tnum' +
              (item.showRemaining > 0 ? " entry-band__due" : "") + '">' + fmt(item.showRemaining) + "</span></span>" +
              '<span class="entry-state' + (item.showRemaining > 0 ? " entry-state--open" : "") + '">' +
              (item.showRemaining > 0 ? "Open" : "Cleared") + "</span>" +
              "</div>" +
              (item.reason
                ? '<p class="entry-reason">' + ic("info", 13, 2.3) + "<span>" + esc(item.reason) + "</span></p>"
                : "") +
              '<div class="entry-actions entry-actions--2">' +
              '<button type="button" class="btn btn--soft btn--xs" data-act="open-edit-credit" data-id="' +
              item.id + '">' + ic("pencil", 14, 2.2) + "Edit</button>" +
              '<button type="button" class="btn btn--quiet btn--xs" data-act="delete-credit" data-id="' +
              item.id + '">' + ic("trash", 14, 2.2) + "Delete</button>" +
              "</div></li>"
            );
          })
          .join("") +
        "</ul>";
    }

    var paymentList;
    if (!payments.length) {
      paymentList = ui.emptyState("banknote", "No payments yet",
        "Every payment you receive against credit will be recorded here.");
    } else {
      paymentList =
        '<ul class="entry-list">' +
        payments
          .map(function (item) {
            return (
              '<li class="entry-card" data-payment-id="' + item.id + '">' +
              '<div class="entry-card__head">' +
              '<span class="entry-card__main">' +
              '<span class="entry-card__date">' + esc(Z.relativeDay(item.date)) + "</span>" +
              '<span class="entry-card__sub">Payment received</span>' +
              "</span>" +
              '<span class="entry-card__right">' +
              '<span class="entry-card__cap">Received</span>' +
              '<span class="entry-card__total entry-card__total--brand tnum">' + fmt(item.amount) + "</span>" +
              "</span></div>" +
              '<div class="entry-actions entry-actions--2">' +
              '<button type="button" class="btn btn--soft btn--xs" data-act="open-edit-payment" data-id="' +
              item.id + '">' + ic("pencil", 14, 2.2) + "Edit</button>" +
              '<button type="button" class="btn btn--quiet btn--xs" data-act="delete-payment" data-id="' +
              item.id + '">' + ic("trash", 14, 2.2) + "Delete</button>" +
              "</div></li>"
            );
          })
          .join("") +
        "</ul>";
    }

    var subtitle =
      "Customer #" + number + (company ? " · " + company : "") + " · Credit history";

    var inner =
      overlayBar(name, subtitle) +
      '<div class="overlay__scroll" data-scroll-key="' + esc(ov.key) + '">' +
      '<div class="px-4 pb-6 pt-4">' +
      /* pending hero */
      '<div class="card hero">' +
      '<div class="hero__row"><span class="hero__main">' +
      '<span class="hero__cap">Pending Credit</span>' +
      '<span class="hero__value tnum" data-testid="history-pending" data-num="historyPending" data-value="' +
      pending + '" data-format="money">' + fmt(pending) + "</span></span>" +
      '<span class="hero__badge' + (pending > 0 ? " hero__badge--due" : "") + '">' +
      (pending > 0 ? "Pending" : "Cleared") + "</span></div>" +
      '<div class="stat-grid">' +
      ui.statTile("credit", "Credited", fmt(credited)) +
      ui.statTile("banknote", "Received", fmt(received)) +
      ui.statTile("scroll", "Entries", String(credits.length)) +
      "</div>" +
      (pending > 0
        ? '<button type="button" class="btn btn--strong btn--full hero__cta" data-act="open-receive" data-id="' +
          customerId + '">' + ic("banknote", 16, 2.2) + "Receive Payment</button>"
        : '<p class="hero__cleared">' + ic("checkCircle", 14, 2.3) +
          "All credit has been received for this customer.</p>") +
      "</div>" +
      /* credit entries */
      '<div class="card">' +
      ui.sectionHead("credit", "Credit Entries",
        '<span>' + credits.length + " total</span>") +
      creditList +
      "</div>" +
      /* payments */
      '<div class="card">' +
      ui.sectionHead("banknote", "Payments Received",
        '<span>' + payments.length + " total</span>") +
      paymentList +
      "</div>" +
      '<p class="history-foot">Credit records are stored on this device only.</p>' +
      "</div></div>";

    return overlayShell(ov.key, "right", inner);
  }

  /* ---------------- Edit Entry ---------------- */
  function editHtml(ov) {
    if (!S.edit) return overlayShell(ov.key, "right", overlayBar("Edit Entry", null) + '<div class="overlay__scroll"></div>');
    var entry = S.edit.entry;
    var subtitle = entry.customerName + " · " + Z.formatDate(entry.date);
    var inner =
      overlayBar("Edit Entry", subtitle) +
      '<div class="overlay__scroll overlay__scroll--edit" data-scroll-key="' + esc(ov.key) + '">' +
      '<div class="px-4 pt-4">' +
      Z.khataFormHtml(editCtx()) +
      "</div></div>" +
      '<div class="action-bar action-bar--overlay no-print">' +
      '<div class="action-bar__inner">' +
      '<button type="button" class="btn btn--soft" data-act="edit-cancel">' + ic("x", 16, 2.2) + "Cancel</button>" +
      '<button type="button" class="btn btn--strong" data-act="edit-save">' + ic("save", 16, 2.2) + "Save Changes</button>" +
      "</div></div>";
    return overlayShell(ov.key, "right", inner);
  }

  /* ---------------- Receipt ---------------- */
  function metaCell(label, value, sub) {
    return (
      '<div class="rc-meta__cell">' +
      '<p class="rc-meta__label">' + esc(label) + "</p>" +
      '<p class="rc-meta__value tnum">' + esc(value) + "</p>" +
      (sub ? '<p class="rc-meta__sub">' + esc(sub) + "</p>" : "") +
      "</div>"
    );
  }

  function receiptHtml(ov) {
    var entry = ov.entry;
    if (!entry) return overlayShell(ov.key, "up", overlayBar("Receipt", null) + '<div class="overlay__scroll"></div>');
    var items = entry.items || [];
    var isDraft = Boolean(entry.draft);
    var creditAmount = Z.round2(entry.creditAmount || 0);
    var moneyOnly = creditAmount > 0 && !items.length;

    var bodyItems;
    if (moneyOnly) {
      bodyItems =
        '<div class="rc-section">' +
        '<p class="rc-section__cap">Credit</p>' +
        '<div class="rc-credit">' +
        '<span class="rc-credit__label">' + ic("credit", 16, 2.2) + "Money given on credit</span>" +
        '<span class="rc-credit__amount tnum">Rs ' + Z.formatNumber(creditAmount) + "</span>" +
        "</div></div>";
    } else {
      var table = items.length
        ? '<table class="rc-table"><colgroup>' +
          '<col style="width:8%"><col style="width:40%"><col style="width:13%"><col style="width:19%"><col style="width:20%">' +
          "</colgroup><thead><tr>" +
          '<th class="rc-th">#</th><th class="rc-th">Description</th><th class="rc-th rc-th--r">Qty</th>' +
          '<th class="rc-th rc-th--r">Rate</th><th class="rc-th rc-th--r">Amount</th>' +
          "</tr></thead><tbody>" +
          items
            .map(function (item, index) {
              return (
                "<tr>" +
                '<td class="rc-td tnum">' + (index + 1) + "</td>" +
                '<td class="rc-td rc-td--desc">' + esc(item.desc || "Item") + "</td>" +
                '<td class="rc-td rc-td--r tnum">' + Z.formatNumber(item.qty) + "</td>" +
                '<td class="rc-td rc-td--r tnum">' + Z.formatNumber(item.price) + "</td>" +
                '<td class="rc-td rc-td--r tnum rc-td--bold">' + Z.formatNumber(item.subtotal) + "</td>" +
                "</tr>"
              );
            })
            .join("") +
          "</tbody></table>"
        : '<div class="rc-nopay"><p class="rc-nopay__title">Payment recorded</p>' +
          '<p class="rc-nopay__cap">This entry records an amount paid against the previous balance.</p></div>';

      bodyItems =
        '<div class="rc-section">' +
        '<p class="rc-section__cap">Items · all amounts in Rs</p>' +
        table +
        (creditAmount > 0
          ? '<div class="rc-credit rc-credit--compact"><span class="rc-credit__label">' +
            ic("credit", 15, 2.2) + 'Credit</span><span class="rc-credit__amount tnum">Rs ' +
            Z.formatNumber(creditAmount) + "</span></div>"
          : "") +
        "</div>";
    }

    var totals = moneyOnly
      ? ""
      : '<div class="rc-totals">' +
        (items.length
          ? '<div class="rc-total-row"><span class="rc-total-row__label">Items Total</span>' +
            '<span class="rc-total-row__value tnum">Rs ' + Z.formatNumber(entry.itemsTotal) + "</span></div>"
          : "") +
        (entry.carried > 0
          ? '<div class="rc-total-row"><span class="rc-total-row__label">Previous Balance</span>' +
            '<span class="rc-total-row__value tnum">Rs ' + Z.formatNumber(entry.carried) + "</span></div>"
          : "") +
        '<div class="rc-total-row rc-total-row--strong"><span class="rc-total-row__label">Total Balance</span>' +
        '<span class="rc-total-row__value tnum">Rs ' + Z.formatNumber(entry.total) + "</span></div>" +
        '<div class="rc-total-row"><span class="rc-total-row__label">Amount Paid</span>' +
        '<span class="rc-total-row__value tnum">Rs ' + Z.formatNumber(entry.paid) + "</span></div>" +
        '<div class="rc-remaining' + (entry.remaining > 0 ? " rc-remaining--due" : "") + '">' +
        '<span class="rc-remaining__label">' +
        (entry.remaining > 0 ? ic("wallet", 15, 2.2) : ic("banknote", 15, 2.2)) +
        "Remaining Balance</span>" +
        '<span class="rc-remaining__value tnum">' + fmt(entry.remaining) + "</span></div>" +
        (entry.remaining === 0
          ? '<p class="rc-paidinfull">Paid in full</p>'
          : "") +
        "</div>";

    var inner =
      overlayBar("Receipt", Z.receiptRef(entry.number) + " · " + Z.formatDate(entry.date)) +
      '<div class="overlay__scroll" data-scroll-key="' + esc(ov.key) + '">' +
      '<div class="px-4 pt-4 pb-6">' +
      (isDraft
        ? '<p class="notice">' + ic("info", 15, 2.3) +
          "<span>This is a preview. Go back and choose Save Khata to keep the entry in the ledger.</span></p>"
        : "") +
      '<div class="receipt card" id="receipt-print" data-print-root>' +
      '<div class="rc-letterhead">' +
      '<div class="rc-letterhead__logo">' + Z.logoMark(46, 14) + "</div>" +
      '<p class="rc-letterhead__name">Zain Trading</p>' +
      '<p class="rc-letterhead__sub">Khata Receipt</p>' +
      '<p class="rc-letterhead__ref tnum">' + Z.receiptRef(entry.number) + " · " + Z.formatDate(entry.date) + "</p>" +
      "</div>" +
      '<div class="rc-meta">' +
      metaCell("Customer No", "#" + entry.customerNumber) +
      metaCell("Date", Z.formatDate(entry.date)) +
      metaCell("Customer Name", entry.customerName, entry.company || null) +
      metaCell("Phone", entry.phone || "Not provided") +
      "</div>" +
      bodyItems +
      totals +
      '<div class="rc-foot">' +
      '<p class="rc-foot__main">Thank you for your business.</p>' +
      '<p class="rc-foot__cap">ZAIN TRADING · computer generated receipt · no signature required</p>' +
      "</div>" +
      "</div></div></div>" +
      '<div class="overlay__foot">' +
      '<div class="overlay__foot-grid">' +
      '<button type="button" class="btn btn--strong" data-act="print-receipt">' + ic("printer", 16, 2.2) + "Print / PDF</button>" +
      '<a class="btn btn--soft" href="' + esc(Z.whatsappLink(entry)) + '" target="_blank" rel="noreferrer" ' +
      'aria-label="Share this receipt on WhatsApp">' + ic("message", 16, 2.2) + "WhatsApp</a>" +
      "</div></div>";
    return overlayShell(ov.key, "up", inner);
  }

  function overlayHtml(ov) {
    if (ov.type === "detail") return detailHtml(ov);
    if (ov.type === "history") return historyHtml(ov);
    if (ov.type === "edit") return editHtml(ov);
    if (ov.type === "receipt") return receiptHtml(ov);
    return "";
  }

  /* ---------------- overlay stack ops ---------------- */
  function pushOverlay(entry) {
    entry.key = entry.type + ":" + (entry.customerId || entry.entryId || (entry.entry && entry.entry.id) || S.overlays.length);
    S.overlays.push(entry);
    Z.render();
  }

  function openDetail(customerId) {
    pushOverlay({ type: "detail", customerId: customerId });
  }

  function openHistory(customerId) {
    pushOverlay({ type: "history", customerId: customerId });
  }

  function openReceiptFor(entry) {
    pushOverlay({ type: "receipt", entry: entry });
  }

  function openEdit(entryId) {
    var entry = S.entries.find(function (e) { return e.id === entryId; });
    if (!entry) return;
    var locked = Z.getCustomer(entry.customerId);
    S.edit = {
      entryId: entryId,
      entry: entry,
      locked: locked,
      form: {
        name: entry.customerName || "",
        phone: entry.phone || "",
        company: (locked && locked.company) || entry.company || "",
        date: entry.date || Z.todayISO(),
        items:
          entry.items && entry.items.length
            ? entry.items.map(function (item) {
                return {
                  id: item.id || Z.uid("it"),
                  desc: item.desc || "",
                  qty: item.qty ? String(item.qty) : "",
                  price: item.price ? String(item.price) : "",
                };
              })
            : [Z.makeItem()],
        paid: entry.paid ? String(entry.paid) : "",
        credit: false,
        creditAmount: "",
        reason: "",
      },
      errors: {},
    };
    pushOverlay({ type: "edit", entryId: entryId });
  }

  function closeTopOverlay() {
    if (!S.overlays.length) return;
    var top = S.overlays[S.overlays.length - 1];
    if (top.type === "edit") S.edit = null;
    S.overlays.pop();
    Z.render();
  }

  function closeAllOverlays() {
    S.overlays = [];
    S.edit = null;
  }

  function editCtx() {
    return {
      mode: "edit",
      form: S.edit.form,
      errors: S.edit.errors,
      entry: S.edit.entry,
      locked: S.edit.locked,
    };
  }

  function renderOverlayRoot() {
    var root = document.getElementById("overlay-root");
    if (!root) return;
    /* remove nodes that fell out of the stack */
    while (root.children.length > S.overlays.length) {
      root.lastElementChild.remove();
    }
    S.overlays.forEach(function (ov, index) {
      var html = overlayHtml(ov);
      var existing = root.children[index];
      if (existing && existing.getAttribute("data-key") === ov.key) {
        /* keep the shell node so its slide animation does not replay */
        var tmp = document.createElement("div");
        tmp.innerHTML = html;
        if (tmp.firstElementChild) existing.innerHTML = tmp.firstElementChild.innerHTML;
      } else {
        var tmp2 = document.createElement("div");
        tmp2.innerHTML = html;
        var node = tmp2.firstElementChild;
        if (existing) root.replaceChild(node, existing);
        else root.appendChild(node);
      }
    });
  }

  Z.remainingByCreditMap = remainingByCreditMap;
  Z.overlayHtml = overlayHtml;
  Z.pushOverlay = pushOverlay;
  Z.openDetail = openDetail;
  Z.openHistory = openHistory;
  Z.openReceiptFor = openReceiptFor;
  Z.openEdit = openEdit;
  Z.closeTopOverlay = closeTopOverlay;
  Z.closeAllOverlays = closeAllOverlays;
  Z.editCtx = editCtx;
  Z.renderOverlayRoot = renderOverlayRoot;
})();

/* ============================================================
   15. Sheets, dialogs, success overlay
   ============================================================ */
(function () {
  "use strict";
  var Z = window.__ZT;
  var S = Z.S;
  var esc = Z.esc;
  var ic = Z.ic;
  var fmt = Z.formatMoney;

  /* ---------------- bottom sheets ---------------- */
  function openReceive(customerId) {
    S.sheet = {
      type: "receive",
      customerId: customerId,
      amount: "",
      date: Z.todayISO(),
      errors: {},
    };
    Z.render();
  }

  function openEditCredit(creditId) {
    var credit = S.credits.find(function (c) { return c.id === creditId; });
    if (!credit) return;
    S.sheet = {
      type: "edit-credit",
      id: creditId,
      customerId: credit.customerId,
      amount: String(credit.amount),
      date: credit.date,
      reason: credit.reason || "",
      errors: {},
    };
    Z.render();
  }

  function openEditPayment(paymentId) {
    var payment = S.creditPayments.find(function (p) { return p.id === paymentId; });
    if (!payment) return;
    S.sheet = {
      type: "edit-payment",
      id: paymentId,
      customerId: payment.customerId,
      amount: String(payment.amount),
      date: payment.date,
      errors: {},
    };
    Z.render();
  }

  function sheetTitle(sheet) {
    if (sheet.type === "receive") return "Receive Payment";
    if (sheet.type === "edit-credit") return "Edit Credit";
    return "Edit Payment";
  }

  function sheetSubtitle(sheet) {
    var customer = Z.getCustomer(sheet.customerId);
    var name = customer ? customer.name : "";
    var pending = Z.pendingForCustomer(sheet.customerId);
    return name + " · " + fmt(pending) + " pending";
  }

  function sheetFieldError(errors, key) {
    return errors[key]
      ? '<p class="field__msg field__msg--error" id="err-sheet.' + key + '">' +
        ic("alertCircle", 13, 2.4) + "<span>" + esc(errors[key]) + "</span></p>"
      : "";
  }

  function sheetHtml(sheet) {
    var body = "";
    var primary = "";
    if (sheet.type === "receive") {
      primary = "Receive Payment";
      body =
        Z.textInput({
          id: "f-sheet-amount", label: "Amount Received", required: true,
          value: sheet.amount, placeholder: "0", prefix: "Rs", inputMode: "decimal",
          error: sheet.errors.amount,
          hint: "Full or partial - up to " + fmt(Z.pendingForCustomer(sheet.customerId)),
          model: "sheet.amount", fk: "sheet.amount",
        }) +
        '<div class="mt-3">' +
        Z.textInput({
          id: "f-sheet-date", label: "Payment Date", required: true,
          value: sheet.date, type: "date", error: sheet.errors.date,
          model: "sheet.date", fk: "sheet.date",
        }) +
        "</div>" +
        '<p class="sheet-note">The pending amount updates as soon as the payment is saved.</p>';
    } else if (sheet.type === "edit-credit") {
      primary = "Save Changes";
      body =
        Z.textInput({
          id: "f-sheet-amount", label: "Credit Amount", required: true,
          value: sheet.amount, placeholder: "0", prefix: "Rs", inputMode: "decimal",
          error: sheet.errors.amount,
          hint: "Pending credit recalculates as soon as you save.",
          model: "sheet.amount", fk: "sheet.amount",
        }) +
        '<div class="mt-3">' +
        Z.textInput({
          id: "f-sheet-date", label: "Credit Date", required: true,
          value: sheet.date, type: "date", error: sheet.errors.date,
          model: "sheet.date", fk: "sheet.date",
        }) +
        "</div>" +
        '<div class="mt-3">' +
        Z.textInput({
          id: "f-sheet-reason", label: "Reason",
          value: sheet.reason, placeholder: "Optional", maxLength: 150,
          error: sheet.errors.reason,
          hint: "Why the money is given - for your records.",
          model: "sheet.reason", fk: "sheet.reason",
        }) +
        "</div>";
    } else {
      primary = "Save Changes";
      body =
        Z.textInput({
          id: "f-sheet-amount", label: "Amount Received", required: true,
          value: sheet.amount, placeholder: "0", prefix: "Rs", inputMode: "decimal",
          error: sheet.errors.amount,
          hint: "Pending credit recalculates as soon as you save.",
          model: "sheet.amount", fk: "sheet.amount",
        }) +
        '<div class="mt-3">' +
        Z.textInput({
          id: "f-sheet-date", label: "Payment Date", required: true,
          value: sheet.date, type: "date", error: sheet.errors.date,
          model: "sheet.date", fk: "sheet.date",
        }) +
        "</div>";
    }

    return (
      '<div class="sheet-layer">' +
      '<div class="sheet-backdrop" data-act="sheet-close"></div>' +
      '<div class="sheet" role="dialog" aria-modal="true" aria-label="' + esc(sheetTitle(sheet)) + '">' +
      '<div class="sheet__head">' +
      '<div class="sheet__grab"></div>' +
      '<div class="sheet__row">' +
      '<span class="sheet__icon">' +
      ic(sheet.type === "edit-credit" ? "credit" : "banknote", 17, 2.2) +
      "</span>" +
      '<div class="sheet__titles"><h2>' + esc(sheetTitle(sheet)) + "</h2>" +
      "<p>" + esc(sheetSubtitle(sheet)) + "</p></div>" +
      '<button type="button" class="icon-btn" aria-label="Close" data-act="sheet-close">' +
      ic("x", 17, 2.2) + "</button>" +
      "</div></div>" +
      '<div class="sheet__body" id="sheet-body">' + body + "</div>" +
      '<div class="sheet__foot">' +
      '<div class="sheet__foot-grid">' +
      '<button type="button" class="btn btn--quiet" data-act="sheet-close">Cancel</button>' +
      '<button type="button" class="btn btn--strong" data-act="sheet-submit">' + esc(primary) + "</button>" +
      "</div></div>" +
      "</div></div>"
    );
  }

  function patchSheetErrors() {
    var sheet = S.sheet;
    if (!sheet) return;
    var body = document.getElementById("sheet-body");
    if (!body) return;
    ["amount", "date", "reason"].forEach(function (key) {
      var node = document.getElementById("err-sheet." + key);
      var input = body.querySelector('[data-model="sheet.' + key + '"]');
      if (sheet.errors[key]) {
        if (node) {
          node.querySelector("span").textContent = sheet.errors[key];
        } else if (input) {
          input.closest(".field").insertAdjacentHTML("beforeend",
            '<p class="field__msg field__msg--error" id="err-sheet.' + key + '">' +
            ic("alertCircle", 13, 2.4) + "<span>" + esc(sheet.errors[key]) + "</span></p>");
        }
        if (input) input.classList.add("input--error");
      } else {
        if (node) node.remove();
        if (input) input.classList.remove("input--error");
      }
    });
  }

  function renderSheetRoot() {
    var root = document.getElementById("sheet-root");
    if (!root) return;
    if (!S.sheet) {
      root.innerHTML = "";
      return;
    }
    var key = S.sheet.type + ":" + S.sheet.id;
    var existing = root.querySelector(".sheet");
    if (existing && existing.getAttribute("data-sheet-key") === key) {
      /* same sheet stays mounted: patch fields only */
      var body = document.getElementById("sheet-body");
      if (body) {
        var fresh = document.createElement("div");
        fresh.innerHTML = sheetHtml(S.sheet);
        var freshBody = fresh.querySelector("#sheet-body");
        if (freshBody) body.innerHTML = freshBody.innerHTML;
      }
      return;
    }
    root.innerHTML = sheetHtml(S.sheet);
    var sheetEl = root.querySelector(".sheet");
    if (sheetEl) sheetEl.setAttribute("data-sheet-key", key);
  }

  function submitSheet() {
    var sheet = S.sheet;
    if (!sheet) return;
    sheet.errors = {};

    if (sheet.type === "receive") {
      var value = Z.round2(Z.toNumber(sheet.amount));
      var pending = Z.pendingForCustomer(sheet.customerId);
      if (!value) sheet.errors.amount = "Enter the amount received.";
      else if (value > pending) {
        sheet.errors.amount = "Amount cannot be more than " + fmt(pending) + " pending.";
      }
      if (!sheet.date) sheet.errors.date = "Select the payment date.";
      if (sheet.errors.amount || sheet.errors.date) {
        renderSheetRoot();
        return;
      }
      var result = Z.receivePayment(sheet.customerId, value, sheet.date);
      if (!result.ok) {
        sheet.errors.amount = result.message;
        renderSheetRoot();
        return;
      }
      var customer = Z.getCustomer(sheet.customerId);
      var name = customer ? customer.name : "";
      S.sheet = null;
      Z.toast.success(
        result.cleared
          ? fmt(value) + " received from " + name + ". Pending credit cleared."
          : fmt(value) + " received from " + name + ". " + fmt(result.pendingAfter) + " still pending.",
        "Payment received"
      );
      Z.render();
      return;
    }

    var v = Z.round2(Z.toNumber(sheet.amount));
    var isCredit = sheet.type === "edit-credit";
    if (!(v > 0)) {
      sheet.errors.amount = isCredit
        ? "Credit amount must be greater than zero."
        : "Enter an amount greater than zero.";
    }
    if (!sheet.date) sheet.errors.date = "Select the date.";
    if (isCredit && String(sheet.reason || "").length > 150) {
      sheet.errors.reason = "Reason cannot be more than 150 characters.";
    }
    if (sheet.errors.amount || sheet.errors.date || sheet.errors.reason) {
      renderSheetRoot();
      return;
    }

    var res = isCredit
      ? Z.updateCredit(sheet.id, { amount: v, date: sheet.date, reason: sheet.reason })
      : Z.updatePayment(sheet.id, { amount: v, date: sheet.date });
    if (!res.ok) {
      Z.toast.error(res.message, "Cannot save changes");
      return; /* sheet stays open */
    }
    S.sheet = null;
    Z.toast.success(isCredit ? "Credit entry updated." : "Payment updated.", "Changes saved");
    Z.render();
  }

  /* ---------------- confirm dialogs ---------------- */
  function openDialog(dialog) {
    S.dialog = dialog;
    Z.render();
  }

  function dialogConfig(dialog) {
    if (dialog.type === "delete-entry") {
      var entry = S.entries.find(function (e) { return e.id === dialog.entryId; });
      var customer = entry ? Z.getCustomer(entry.customerId) : null;
      return {
        title: "Delete this entry?",
        message: "The entry will be removed and the customer balance recalculated. This cannot be undone.",
        detail: entry
          ? '<div class="dialog-detail"><p class="dialog-detail__date">' +
            Z.formatDate(entry.date) + '</p><p class="dialog-detail__amount tnum">' +
            fmt(entry.total) + "</p></div>"
          : null,
        confirmLabel: "Delete Entry",
        cancelLabel: "Keep It",
        customerName: customer ? customer.name : "",
        dateLabel: entry ? "of " + Z.formatDate(entry.date) : "",
      };
    }
    if (dialog.type === "delete-credit") {
      var credit = S.credits.find(function (c) { return c.id === dialog.id; });
      return {
        title: "Delete this credit entry?",
        message: "Credit of " + fmt(credit ? credit.amount : 0) +
          " will be removed and pending credit recalculated.",
        confirmLabel: "Delete",
        cancelLabel: "Keep It",
      };
    }
    if (dialog.type === "delete-payment") {
      var payment = S.creditPayments.find(function (p) { return p.id === dialog.id; });
      return {
        title: "Delete this payment?",
        message: "Payment of " + fmt(payment ? payment.amount : 0) +
          " will be removed and pending credit recalculated.",
        confirmLabel: "Delete",
        cancelLabel: "Keep It",
      };
    }
    if (dialog.type === "logout") {
      return {
        title: "Log out?",
        message: "You will need to sign in again to open the khata. Your saved data stays on this device.",
        confirmLabel: "Log Out",
        cancelLabel: "Cancel",
      };
    }
    if (dialog.type === "restore") {
      var payload = dialog.payload;
      return {
        title: "Restore this backup?",
        message: "Everything on this device will be replaced by the records in the selected file. This cannot be undone.",
        detail: payload
          ? '<div class="dialog-detail"><p class="dialog-detail__date">Backup created ' +
            Z.formatDate(String(payload.exportedAt || "").slice(0, 10)) +
            '</p><p class="dialog-detail__amount tnum">' +
            (payload.customers || []).length + " customers · " +
            (payload.entries || []).length + " entries</p></div>"
          : null,
        confirmLabel: "Restore Data",
        cancelLabel: "Cancel",
      };
    }
    return { title: "", message: "", confirmLabel: "Confirm", cancelLabel: "Cancel" };
  }

  function renderDialogRoot() {
    var root = document.getElementById("dialog-root");
    if (!root) return;
    if (!S.dialog) {
      root.innerHTML = "";
      return;
    }
    var cfg = dialogConfig(S.dialog);
    root.innerHTML =
      '<div class="dialog-layer">' +
      '<div class="dialog-backdrop" data-act="dialog-cancel"></div>' +
      '<div class="dialog" role="alertdialog" aria-modal="true" aria-label="' + esc(cfg.title) + '">' +
      '<div class="dialog__row">' +
      '<span class="dialog__icon">' + ic("alertCircle", 19, 2.2) + "</span>" +
      '<div class="dialog__main"><h3>' + esc(cfg.title) + "</h3>" +
      "<p>" + esc(cfg.message) + "</p>" +
      (cfg.detail || "") +
      "</div></div>" +
      '<div class="dialog__actions">' +
      '<button type="button" class="btn btn--quiet btn--full" data-act="dialog-cancel">' +
      esc(cfg.cancelLabel) + "</button>" +
      '<button type="button" class="btn btn--strong btn--full" data-act="dialog-confirm">' +
      esc(cfg.confirmLabel) + "</button>" +
      "</div></div></div>";
  }

  function confirmDialog() {
    var dialog = S.dialog;
    if (!dialog) return;
    var cfg = dialogConfig(dialog);
    S.dialog = null;

    if (dialog.type === "delete-entry") {
      var result = Z.deleteEntry(dialog.entryId);
      if (result && result.ok === false) {
        Z.toast.error(result.message, "Cannot delete entry");
      } else {
        Z.toast.success(
          "Entry " + cfg.dateLabel + " deleted for " + cfg.customerName + ".",
          "Entry deleted"
        );
      }
    } else if (dialog.type === "delete-credit") {
      var rc = Z.deleteCredit(dialog.id);
      if (!rc.ok) Z.toast.error(rc.message, "Cannot delete");
      else Z.toast.success("Credit entry deleted.", "Deleted");
    } else if (dialog.type === "delete-payment") {
      var rp = Z.deletePayment(dialog.id);
      if (!rp.ok) Z.toast.error(rp.message, "Cannot delete");
      else Z.toast.success("Payment deleted.", "Deleted");
    } else if (dialog.type === "logout") {
      Z.logout();
      Z.toast.info("You have been logged out of this device.", "Logged out");
    } else if (dialog.type === "restore") {
      var rr = Z.restore(dialog.payload);
      if (rr.ok) Z.toast.success(rr.message, "Backup restored");
      else Z.toast.error(rr.message, "Restore failed");
    }
    Z.render();
  }

  /* ---------------- success overlay ---------------- */
  function renderSuccessRoot() {
    var root = document.getElementById("success-root");
    if (!root) return;
    if (!S.success) {
      root.innerHTML = "";
      return;
    }
    root.innerHTML =
      '<div class="success-layer">' +
      '<div class="success-card">' +
      '<span class="success-card__mark">' +
      '<svg width="46" height="46" viewBox="0 0 52 52" fill="none" aria-hidden="true">' +
      '<circle cx="26" cy="26" r="22" stroke="#93ABC7" stroke-width="3" stroke-linecap="round" class="success-ring"></circle>' +
      '<path d="M15.5 26.8l7 7 14-14.6" stroke="#42607F" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round" class="success-tick"></path>' +
      "</svg></span>" +
      '<div class="success-card__text"><p class="success-card__title">' + esc(S.success.title) + "</p>" +
      (S.success.message
        ? '<p class="success-card__msg">' + esc(S.success.message) + "</p>"
        : "") +
      "</div></div></div>";
  }

  Z.openReceive = openReceive;
  Z.openEditCredit = openEditCredit;
  Z.openEditPayment = openEditPayment;
  Z.sheetHtml = sheetHtml;
  Z.renderSheetRoot = renderSheetRoot;
  Z.patchSheetErrors = patchSheetErrors;
  Z.submitSheet = submitSheet;
  Z.openDialog = openDialog;
  Z.dialogConfig = dialogConfig;
  Z.renderDialogRoot = renderDialogRoot;
  Z.confirmDialog = confirmDialog;
  Z.renderSuccessRoot = renderSuccessRoot;
})();

/* ============================================================
   16. Render pipeline
   ============================================================ */
(function () {
  "use strict";
  var Z = window.__ZT;
  var S = Z.S;

  function render() {
    var scroll = Z.scrollState();
    Z.rememberFocus();

    var app = document.getElementById("app");
    if (app) app.innerHTML = S.session ? Z.workspace() : Z.loginScreen();

    Z.renderOverlayRoot();
    Z.renderSheetRoot();
    Z.renderDialogRoot();
    Z.renderSuccessRoot();
    Z.renderToastRoot();

    var locked = Boolean(S.overlays.length || S.sheet || S.dialog);
    document.body.classList.toggle("body-locked", locked);

    Z.animateNumbers(document);
    Z.restoreFocus();
    Z.restoreScroll(scroll);
  }

  Z.render = render;
})();

/* ============================================================
   17. Screen actions (login, save, backup, password)
   ============================================================ */
(function () {
  "use strict";
  var Z = window.__ZT;
  var S = Z.S;
  var fmt = Z.formatMoney;

  function doLogin() {
    var L = S.login;
    L.errors = {
      username: L.username.trim() ? "" : "Enter your username.",
      password: L.password ? "" : "Enter your password.",
    };
    L.formError = "";
    if (L.errors.username || L.errors.password) {
      L.shake = true;
      Z.render();
      return;
    }
    var result = Z.login(L.username, L.password);
    if (result.ok) {
      Z.toast.success("You are signed in on this device.", "Welcome back, " + L.username.trim());
      L.password = "";
      L.errors = {};
      Z.render();
      return;
    }
    L.formError = result.message;
    L.password = "";
    L.shake = true;
    Z.toast.error(result.message, "Login failed");
    Z.render();
  }

  function clearLoginError(field) {
    var changed = false;
    if (field === "username" && S.login.errors.username) {
      delete S.login.errors.username;
      var eu = document.getElementById("login-user-err");
      if (eu) eu.remove();
      var iu = document.getElementById("f-username");
      if (iu) iu.classList.remove("input--error");
      changed = true;
    }
    if (field === "password" && S.login.errors.password) {
      delete S.login.errors.password;
      var ep = document.getElementById("login-pass-err");
      if (ep) ep.remove();
      var ip = document.getElementById("f-password");
      if (ip) ip.classList.remove("input--error");
      changed = true;
    }
    return changed;
  }

  function handleSaveEdit() {
    if (!S.edit) return;
    var ctx = Z.editCtx();
    var errors = Z.validateKhata(ctx);
    S.edit.errors = errors;
    if (Z.hasKhataErrors(errors)) {
      Z.render();
      Z.toast.error("Please fix the highlighted fields before saving.", "Check the form");
      return;
    }
    var f = ctx.form;
    var d = Z.formDerived(ctx);
    var result = Z.saveEntry({
      id: S.edit.entryId,
      customerId: S.edit.entry.customerId,
      name: f.name,
      phone: f.phone,
      date: f.date,
      items: f.items,
      paid: f.paid,
      credit: false,
      creditAmount: "",
      reason: "",
      company: f.company,
    });
    if (!result) {
      Z.toast.error("That entry could not be saved. Please try again.", "Save failed");
      return;
    }
    Z.toast.success("Entry for " + result.entry.customerName + " updated.", "Changes saved");
    S.success = {
      title: "Changes Saved",
      message: f.name.trim() + " - customer #" + d.customerNumber,
    };
    Z.render();
    setTimeout(function () {
      S.success = null;
      if (S.overlays.length && S.overlays[S.overlays.length - 1].type === "edit") {
        S.edit = null;
        S.overlays.pop();
      }
      Z.render();
    }, 1100);
  }

  function handleBackup() {
    try {
      var payload = Z.exportEverything();
      var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url;
      link.download = "zain-trading-khata-" + Z.todayISO() + ".json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      Z.toast.success(
        payload.customers.length + " customers and " + payload.entries.length +
          " entries saved to a file.",
        "Backup downloaded"
      );
    } catch (err) {
      Z.toast.error("The backup file could not be created on this device.", "Backup failed");
    }
  }

  function handleRestoreFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var payload = JSON.parse(String(reader.result));
        if (!Z.isValidBackup(payload)) {
          Z.toast.error("That file is not a ZAIN TRADING backup.", "Restore failed");
          return;
        }
        Z.openDialog({ type: "restore", payload: payload });
      } catch (err) {
        Z.toast.error("The selected file could not be read as a backup.", "Restore failed");
      }
    };
    reader.onerror = function () {
      Z.toast.error("The selected file could not be read.", "Restore failed");
    };
    reader.readAsText(file);
  }

  function handleUpdatePassword() {
    var pw = S.settingsForm;
    var next = {};
    if (!pw.current) next.current = "Enter your current password.";
    if (!pw.next) next.next = "Enter a new password.";
    else if (pw.next.length < 4) next.next = "Use at least 4 characters.";
    else if (pw.next === pw.current) next.next = "The new password must be different.";
    if (!pw.confirm) next.confirm = "Confirm the new password.";
    else if (pw.confirm !== pw.next) next.confirm = "Both passwords must match.";

    pw.errors = next;
    if (Object.keys(next).length) {
      Z.toast.error("Please correct the highlighted fields.", "Password not changed");
      Z.render();
      return;
    }
    var result = Z.changePassword(pw.current, pw.next);
    if (!result.ok) {
      pw.errors = { current: result.message, next: "", confirm: "" };
      Z.toast.error(result.message, "Password not changed");
      Z.render();
      return;
    }
    pw.current = "";
    pw.next = "";
    pw.confirm = "";
    pw.errors = {};
    Z.toast.success("Use the new password the next time you sign in.", "Password updated");
    Z.render();
  }

  function openNewEntryFor(customerId) {
    var customer = Z.getCustomer(customerId);
    if (!customer) return;
    Z.closeAllOverlays();
    S.tab = "khata";
    S.tabAnimate = false;
    S.menuOpen = false;
    S.khata.form = Z.emptyForm();
    S.khata.form.name = customer.name;
    S.khata.form.phone = customer.phone || "";
    S.khata.form.company = customer.company || "";
    S.khata.errors = {};
    window.scrollTo({ top: 0 });
    Z.render();
  }

  function printReceipt() {
    var scroller = document.querySelector("[data-print-root] .overlay__scroll") ||
      document.querySelector(".overlay__scroll");
    if (scroller) scroller.scrollTop = 0;
    window.scrollTo(0, 0);
    setTimeout(function () { window.print(); }, 90);
  }

  Z.doLogin = doLogin;
  Z.clearLoginError = clearLoginError;
  Z.handleSaveEdit = handleSaveEdit;
  Z.handleBackup = handleBackup;
  Z.handleRestoreFile = handleRestoreFile;
  Z.handleUpdatePassword = handleUpdatePassword;
  Z.openNewEntryFor = openNewEntryFor;
  Z.printReceipt = printReceipt;
})();

/* ============================================================
   18. Chart patch helper (view/period/selection only)
   ============================================================ */
(function () {
  "use strict";
  var Z = window.__ZT;
  var S = Z.S;

  function patchChart() {
    if (S.tab !== "credit") return;
    var panel = document.getElementById("chart-panel");
    if (panel) panel.innerHTML = Z.creditScreenChartHtml();
  }

  Z.patchChart = patchChart;
})();

/* ============================================================
   19. Events
   ============================================================ */
(function () {
  "use strict";
  var Z = window.__ZT;
  var S = Z.S;

  function setByPath(form, path, value) {
    var parts = path.split(".");
    if (parts[0] === "items" && parts.length === 3) {
      var item = form.items.find(function (i) { return i.id === parts[1]; });
      if (item) item[parts[2]] = value;
      return;
    }
    form[parts[0]] = value;
  }

  function clearKhataError(path) {
    var parts = path.split(".");
    if (parts[0] === "items" && parts.length === 3 && S.khata.errors.rows) {
      var row = S.khata.errors.rows[parts[1]];
      if (row && row[parts[2]]) {
        delete row[parts[2]];
        if (!Object.keys(row).length) delete S.khata.errors.rows[parts[1]];
        var node = document.getElementById("err-" + path);
        if (node) node.remove();
        var input = document.querySelector('[data-model="' + path + '"]');
        if (input) input.classList.remove("input--error");
      }
      return;
    }
    if (S.khata.errors[path]) {
      delete S.khata.errors[path];
      var n = document.getElementById("err-" + path);
      if (n) n.remove();
      var inp = document.querySelector('[data-model="' + path + '"]');
      if (inp) inp.classList.remove("input--error");
    }
  }

  function clearEditError(path) {
    if (!S.edit) return;
    var parts = path.split(".");
    if (parts[0] === "items" && parts.length === 3 && S.edit.errors.rows) {
      var row = S.edit.errors.rows[parts[1]];
      if (row && row[parts[2]]) {
        delete row[parts[2]];
        if (!Object.keys(row).length) delete S.edit.errors.rows[parts[1]];
      }
    } else if (S.edit.errors[path]) {
      delete S.edit.errors[path];
    }
    var node = document.getElementById("err-" + path);
    if (node) node.remove();
    var input = document.querySelector('[data-model="' + path + '"]');
    if (input) input.classList.remove("input--error");
  }

  function sanitizeFor(model, value) {
    if (model.endsWith(".phone")) return Z.sanitizePhone(value);
    if (model.endsWith(".qty") || model.endsWith(".price") || model.endsWith(".paid")) {
      return Z.sanitizeDecimal(value);
    }
    if (model === "khata.creditAmount") return Z.sanitizeSignedDecimal(value);
    if (model === "sheet.amount") {
      if (S.sheet && S.sheet.type === "receive") return Z.sanitizeDecimal(value);
      return Z.sanitizeSignedDecimal(value);
    }
    return value;
  }

  /* ---------------- input ---------------- */
  document.addEventListener("input", function (ev) {
    var el = ev.target;
    if (!el || !el.dataset || !el.dataset.model) return;
    var model = el.dataset.model;
    var raw = el.value;

    if (model === "login.username" || model === "login.password") {
      var key = model.split(".")[1];
      S.login[key] = raw;
      Z.clearLoginError(key);
      return;
    }
    if (model.indexOf("pw.") === 0) {
      var pwKey = model.split(".")[1];
      S.settingsForm[pwKey] = raw;
      if (S.settingsForm.errors[pwKey]) {
        delete S.settingsForm.errors[pwKey];
        var pnode = document.getElementById("err-" + model);
        if (pnode) pnode.remove();
        el.classList.remove("input--error");
      }
      return;
    }
    if (model.indexOf("q.") === 0) {
      var qKey = model.split(".")[1];
      S.query[qKey] = raw;
      if (qKey === "customers") Z.patchCustomers();
      else Z.patchCreditList();
      return;
    }
    if (model.indexOf("sheet.") === 0) {
      var sKey = model.split(".")[1];
      if (!S.sheet) return;
      var sv = sanitizeFor(model, raw);
      if (sv !== raw) el.value = sv;
      S.sheet[sKey] = sv;
      if (S.sheet.errors[sKey]) {
        delete S.sheet.errors[sKey];
        Z.patchSheetErrors();
      }
      return;
    }
    if (model.indexOf("khata.") === 0) {
      var khPath = model.slice(6);
      var kv = sanitizeFor(model, raw);
      if (kv !== raw) el.value = kv;
      setByPath(S.khata.form, khPath, kv);
      clearKhataError(khPath);
      Z.patchKhata();
      return;
    }
    if (model.indexOf("edit.") === 0) {
      var edPath = model.slice(5);
      var ev2 = sanitizeFor(model, raw);
      if (ev2 !== raw) el.value = ev2;
      setByPath(S.edit.form, edPath, ev2);
      clearEditError(edPath);
      var ovRoot = document.querySelector('.overlay[data-key="edit:' + S.edit.entryId + '"]');
      Z.patchForm(Z.editCtx(), ovRoot || document);
      return;
    }
  });

  /* ---------------- suggestions: pointerdown keeps focus ---------------- */
  document.addEventListener("pointerdown", function (ev) {
    var el = ev.target.closest ? ev.target.closest('[data-act="suggest"]') : null;
    if (!el) return;
    ev.preventDefault();
    var customer = Z.getCustomer(el.getAttribute("data-id"));
    if (!customer) return;
    S.khata.form.name = customer.name;
    if (customer.phone) S.khata.form.phone = customer.phone;
    S.khata.nameFocused = false;
    if (S.khata.errors.name) delete S.khata.errors.name;
    Z.render();
  });

  /* ---------------- name focus drives the suggestion list ---------------- */
  document.addEventListener("focusin", function (ev) {
    var el = ev.target;
    if (el && el.dataset && el.dataset.model === "khata.name" && !S.khata.nameFocused) {
      S.khata.nameFocused = true;
      if (S.tab === "khata") Z.patchKhata();
    }
  });
  document.addEventListener("focusout", function (ev) {
    var el = ev.target;
    if (el && el.dataset && el.dataset.model === "khata.name") {
      setTimeout(function () {
        if (S.khata.nameFocused) {
          S.khata.nameFocused = false;
          if (S.tab === "khata") Z.patchKhata();
        }
      }, 0);
    }
  });

  /* ---------------- clicks ---------------- */
  document.addEventListener("click", function (ev) {
    var el = ev.target.closest ? ev.target.closest("[data-act]") : null;
    if (!el) return;
    var act = el.getAttribute("data-act");
    var id = el.getAttribute("data-id");

    switch (act) {
      case "tab": {
        var tab = el.getAttribute("data-tab");
        if (tab !== S.tab) {
          S.tab = tab;
          S.tabAnimate = true;
          S.menuOpen = false;
          window.scrollTo({ top: 0 });
          Z.render();
        }
        break;
      }
      case "menu-toggle":
        S.menuOpen = !S.menuOpen;
        Z.render();
        break;
      case "stay-toggle": {
        var next = !(S.settings.stayLoggedIn !== false);
        Z.setStayLoggedIn(next);
        Z.toast.info(
          next ? "You will stay signed in on this device." : "You will be asked to sign in next time.",
          next ? "Stay logged in enabled" : "Stay logged in disabled"
        );
        Z.render();
        break;
      }
      case "logout-click":
        S.menuOpen = false;
        Z.openDialog({ type: "logout" });
        break;
      case "toggle-credit":
        S.khata.form.credit = !S.khata.form.credit;
        Z.render();
        break;
      case "add-row":
        S.khata.form.items.push(Z.makeItem());
        S.khata.errors.items = "";
        Z.render();
        break;
      case "remove-row":
        if (S.khata.form.items.length > 1) {
          S.khata.form.items = S.khata.form.items.filter(function (i) { return i.id !== id; });
          if (S.khata.errors.rows) delete S.khata.errors.rows[id];
          Z.render();
        }
        break;
      case "use-today":
        S.khata.form.date = Z.todayISO();
        Z.render();
        break;
      case "pay-full": {
        var d = Z.formDerived();
        S.khata.form.paid = String(d.totalValue);
        if (S.khata.errors.paid) delete S.khata.errors.paid;
        Z.render();
        break;
      }
      case "save-khata":
        Z.handleSaveKhata();
        break;
      case "receipt-khata":
        Z.handleReceiptKhata();
        break;
      case "open-detail":
        Z.openDetail(id);
        break;
      case "open-history":
        Z.openHistory(id);
        break;
      case "new-entry":
        Z.openNewEntryFor(id);
        break;
      case "back":
        Z.closeTopOverlay();
        break;
      case "overlay-receipt": {
        var entry = S.entries.find(function (e) { return e.id === id; });
        if (entry) Z.openReceiptFor(entry);
        break;
      }
      case "overlay-edit":
        Z.openEdit(id);
        break;
      case "overlay-delete-entry":
        Z.openDialog({ type: "delete-entry", entryId: id });
        break;
      case "edit-cancel":
        Z.closeTopOverlay();
        break;
      case "edit-save":
        Z.handleSaveEdit();
        break;
      case "open-receive":
        Z.openReceive(id);
        break;
      case "open-edit-credit":
        Z.openEditCredit(id);
        break;
      case "open-edit-payment":
        Z.openEditPayment(id);
        break;
      case "delete-credit":
        Z.openDialog({ type: "delete-credit", id: id });
        break;
      case "delete-payment":
        Z.openDialog({ type: "delete-payment", id: id });
        break;
      case "sheet-close":
        S.sheet = null;
        Z.render();
        break;
      case "sheet-submit":
        Z.submitSheet();
        break;
      case "dialog-cancel":
        S.dialog = null;
        Z.render();
        break;
      case "dialog-confirm":
        Z.confirmDialog();
        break;
      case "clear-customers":
        S.query.customers = "";
        Z.patchCustomers();
        break;
      case "reset-customers":
        S.query.customers = "";
        S.filter = "all";
        Z.render();
        break;
      case "clear-credit":
        S.query.credit = "";
        Z.patchCreditList();
        break;
      case "filter":
        S.filter = el.getAttribute("data-filter");
        Z.render();
        break;
      case "chart-view":
        S.chart.view = el.getAttribute("data-view");
        S.chart.selection = null;
        Z.patchChart();
        break;
      case "chart-period":
        S.chart.period = el.getAttribute("data-period");
        S.chart.selection = null;
        Z.patchChart();
        break;
      case "chart-select":
      case "chart-hit":
        S.chart.selection = el.getAttribute("data-label");
        Z.patchChart();
        break;
      case "backup":
        Z.handleBackup();
        break;
      case "restore-click": {
        var fileInput = document.getElementById("restore-file");
        if (fileInput) fileInput.click();
        break;
      }
      case "update-password":
        Z.handleUpdatePassword();
        break;
      case "print-receipt":
        Z.printReceipt();
        break;
      case "toast-dismiss": {
        var tId = id;
        S.toasts = S.toasts.filter(function (t) { return t.id !== tId; });
        Z.renderToastRoot();
        break;
      }
      default:
        break;
    }
  });

  /* ---------------- file restore ---------------- */
  document.addEventListener("change", function (ev) {
    var el = ev.target;
    if (el && el.id === "restore-file") {
      var file = el.files && el.files[0];
      el.value = "";
      Z.handleRestoreFile(file);
    }
  });

  /* ---------------- login form submit ---------------- */
  document.addEventListener("submit", function (ev) {
    var form = ev.target;
    if (form && form.getAttribute("data-form") === "login") {
      ev.preventDefault();
      Z.doLogin();
    } else {
      ev.preventDefault();
    }
  });

  /* ---------------- escape closes the top layer ---------------- */
  document.addEventListener("keydown", function (ev) {
    if (ev.key !== "Escape") return;
    if (S.dialog) {
      S.dialog = null;
      Z.render();
    } else if (S.sheet) {
      S.sheet = null;
      Z.render();
    } else if (S.overlays.length) {
      Z.closeTopOverlay();
    } else if (S.menuOpen) {
      S.menuOpen = false;
      Z.render();
    }
  });
})();

/* ============================================================
   20. Boot
   ============================================================ */
(function () {
  "use strict";
  var Z = window.__ZT;
  Z.migrateData();
  Z.reloadState();
  Z.render();
})();
