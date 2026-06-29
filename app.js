'use strict';
/* =========================================================================
   TaxLedger — Karnataka Government Employees' Income Tax Calculator
   Built for: Lokesh G.N. — but fully generic & future-proof for any user.
   ========================================================================= */

/* ---------------------------- Utilities ---------------------------- */
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
const INR = (n) => {
  n = Number(n) || 0;
  const neg = n < 0; n = Math.abs(n);
  let s = n.toFixed(0);
  let [int] = s.split('.');
  let last3 = int.slice(-3), rest = int.slice(0, -3);
  if (rest !== '') last3 = ',' + last3;
  let formatted = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + last3;
  return (neg ? '-' : '') + '₹' + formatted;
};
const num = (v) => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
const uid = () => Math.random().toString(36).slice(2, 9);
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
function showToast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(window._toastT); window._toastT = setTimeout(() => t.classList.remove('show'), 2200);
}
function clamp0(n) { return n < 0 ? 0 : n; }

/* ---------------------------- Tax Engine (generic, slab-driven) ---------------------------- */
function slabTax(income, slabs) {
  let tax = 0, prev = 0;
  for (const s of slabs) {
    if (income <= prev) break;
    const upto = s.upto === null ? Infinity : s.upto;
    const top = Math.min(income, upto);
    const amt = Math.max(0, top - prev);
    tax += (amt * s.rate) / 100;
    prev = upto;
    if (income <= upto) break;
  }
  return tax;
}
function rebateAndRelief(taxableIncome, taxBeforeRebate, cfg) {
  let rebate = 0, relief = 0;
  if (taxableIncome <= cfg.limit) {
    rebate = Math.min(taxBeforeRebate, cfg.max);
  } else if (cfg.marginalRelief) {
    relief = Math.max(0, taxBeforeRebate - (taxableIncome - cfg.limit));
  }
  return { rebate, relief, netAfterRebate: taxBeforeRebate - rebate - relief };
}
function computeRegime(income, ded, s) {
  const sd = s.standardDeduction;
  let exemptions = 0;
  if (s.allowExemptions) {
    exemptions += ded.hraExemption || 0;
    exemptions += ded.transportSpecial || 0;
    exemptions += ded.otherU10 || 0;
  }
  let grossIncome = (income.gross - sd) - exemptions;
  if (s.allowProfTaxDeduction) grossIncome -= (ded.profTax || 0);

  const otherIncome = ded.otherIncome || 0;
  let homeLoanInt = 0;
  if (s.allowHomeLoanInterest) homeLoanInt = Math.min(ded.homeLoanInterest || 0, s.homeLoanInterestCap);

  const grossTotalIncome = clamp0(grossIncome + otherIncome - homeLoanInt);

  const via = {};
  let chapterVIA = 0;
  if (s.allowChapterVIA) {
    via.sec80C = Math.min(ded.sec80C || 0, s.cap80CCE);
    via.nps80CCD1B = Math.min(ded.nps80CCD1B || 0, s.capNPS1B);
    const selfCap = ded.selfSenior ? s.cap80DSeniorSelf : s.cap80DSelf;
    const parentCap = ded.parentSenior ? s.cap80DSeniorParent : s.cap80DParent;
    via.sec80DSelf = Math.min((ded.med80DSelf || 0) + (ded.preventiveSelf || 0), selfCap);
    via.sec80DParent = Math.min((ded.med80DParent || 0) + (ded.preventiveParent || 0), parentCap);
    via.sec80E = ded.sec80E || 0;
    via.sec80DD = Math.min(ded.sec80DD || 0, ded.ddSevere ? s.cap80DDSevere : s.cap80DDNormal);
    via.sec80DDB = Math.min(ded.sec80DDB || 0, ded.ddbSenior ? s.cap80DDBSenior : s.cap80DDBNormal);
    via.sec80G = ded.sec80G || 0;
    via.sec80U = Math.min(ded.sec80U || 0, ded.uSevere ? s.cap80USevere : s.cap80UNormal);
    via.sec80TTA = Math.min(ded.sec80TTA || 0, ded.seniorTTB ? s.cap80TTB : s.cap80TTA);
    via.other = ded.otherVIA || 0;
    chapterVIA = Object.values(via).reduce((a, b) => a + b, 0);
  }
  let ccd2 = 0;
  if (s.allow80CCD2) {
    const cap = (s.ccd2Pct / 100) * (income.basicDaAnnual || 0);
    ccd2 = Math.min(ded.empNPS80CCD2 || 0, cap);
  }
  const totalDeduction = chapterVIA + ccd2;
  const taxableIncome = clamp0(grossTotalIncome - totalDeduction);
  const taxBeforeRebate = slabTax(taxableIncome, s.slabs);
  const { rebate, relief, netAfterRebate } = rebateAndRelief(taxableIncome, taxBeforeRebate, s.rebate87A);
  const taxPayableBeforeCess = clamp0(netAfterRebate);
  const cess = (s.cessPct / 100) * taxPayableBeforeCess;
  const netTax = taxPayableBeforeCess + cess;
  return {
    grossSalary: income.gross, standardDeduction: sd, exemptions, profTax: s.allowProfTaxDeduction ? (ded.profTax || 0) : 0,
    grossIncome, otherIncome, homeLoanInt, grossTotalIncome, via, chapterVIA, ccd2, totalDeduction,
    taxableIncome, taxBeforeRebate, rebate, relief, taxPayableBeforeCess, cess, netTax,
  };
}

/* ---------------------------- Default FY2025-26 settings profile ---------------------------- */
function defaultFY2025() {
  return {
    label: 'FY 2025-26 (AY 2026-27)',
    old: {
      standardDeduction: 50000,
      allowExemptions: true, allowProfTaxDeduction: true, allowHomeLoanInterest: true, homeLoanInterestCap: 200000,
      allowChapterVIA: true, allow80CCD2: true, ccd2Pct: 14,
      cap80CCE: 150000, capNPS1B: 50000,
      cap80DSelf: 25000, cap80DSeniorSelf: 50000, cap80DParent: 25000, cap80DSeniorParent: 50000,
      cap80DDNormal: 75000, cap80DDSevere: 125000,
      cap80DDBNormal: 40000, cap80DDBSenior: 100000,
      cap80UNormal: 75000, cap80USevere: 125000,
      cap80TTA: 10000, cap80TTB: 50000,
      slabs: [
        { upto: 250000, rate: 0 }, { upto: 500000, rate: 5 }, { upto: 1000000, rate: 20 }, { upto: null, rate: 30 },
      ],
      rebate87A: { limit: 500000, max: 12500, marginalRelief: false },
      cessPct: 4,
    },
    new: {
      standardDeduction: 75000,
      allowExemptions: false, allowProfTaxDeduction: false, allowHomeLoanInterest: false, homeLoanInterestCap: 0,
      allowChapterVIA: false, allow80CCD2: true, ccd2Pct: 14,
      slabs: [
        { upto: 400000, rate: 0 }, { upto: 800000, rate: 5 }, { upto: 1200000, rate: 10 },
        { upto: 1600000, rate: 15 }, { upto: 2000000, rate: 20 }, { upto: 2400000, rate: 25 }, { upto: null, rate: 30 },
      ],
      rebate87A: { limit: 1200000, max: 60000, marginalRelief: true },
      cessPct: 4,
    },
  };
}

const MONTH_NAMES = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
const SAL_COLS = ['basic', 'da', 'hra', 'sfn', 'other', 'tds', 'pt', 'gis', 'lic', 'kgid', 'gpf', 'kass', 'donation', 'otherDed'];
function emptyMonthRow(label, type) {
  const r = { id: uid(), label, type: type || 'month', daPct: 0 };
  SAL_COLS.forEach(c => r[c] = 0);
  return r;
}
function defaultMonths(fyStartYear) {
  return MONTH_NAMES.map((m, i) => {
    const yr = i < 9 ? fyStartYear : fyStartYear + 1; // Apr-Dec = startYear, Jan-Mar = startYear+1
    return emptyMonthRow(`${m}-${yr}`, 'month');
  });
}
/* Month rows derive DA from DA% x Basic, and HRA from the single global HRA% x Basic.
   Extra rows (arrears, EL encashment, etc.) keep DA/HRA as plain editable lumpsum amounts. */
function recomputeRowDA(row) { if (row.type === 'month') row.da = +(num(row.basic) * num(row.daPct) / 100).toFixed(2); }
function recomputeRowHRA(row) { if (row.type === 'month') row.hra = +(num(row.basic) * num(STATE.hra.pct) / 100).toFixed(2); }
function recomputeAllHRA() { allRows().forEach(recomputeRowHRA); }

/* ---------------------------- Default app state ---------------------------- */
function defaultState() {
  return {
    meta: { institution: '', name: '', designation: '', pan: '', empId: '', fyId: 'fy2025-26' },
    months: defaultMonths(2025),
    extraRows: [],
    hra: { pct: 0, rentMonthly: 0, isMetro: false },
    oldDed: {
      plis: 0, tuition: 0, homeLoanPrincipal: 0, taxSavingFD: 0, mutualFund: 0, sukanya: 0, otherSec80C: 0,
      nps80CCD1B: 0, empNPS80CCD2: 0,
      med80DSelf: 0, selfSenior: false, med80DParent: 0, parentSenior: false, preventiveSelf: 0, preventiveParent: 0,
      sec80E: 0, sec80DD: 0, ddSevere: false, sec80DDB: 0, ddbSenior: false,
      sec80G: 0, sec80U: 0, uSevere: false, sec80TTA: 0, seniorTTB: false, otherVIA: 0,
      homeLoanInterest: 0, otherIncome: 0, otherU10: 0, transportSpecial: 0,
    },
    newDed: { empNPS80CCD2: 0 },
    settingsProfiles: { 'fy2025-26': defaultFY2025() },
    activeFY: 'fy2025-26',
  };
}

const LS_KEY = 'taxledger_state_v1';
function loadState() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    const def = defaultState();
    // shallow-merge to survive schema upgrades gracefully
    return Object.assign({}, def, parsed, {
      meta: Object.assign({}, def.meta, parsed.meta),
      hra: Object.assign({}, def.hra, parsed.hra),
      oldDed: Object.assign({}, def.oldDed, parsed.oldDed),
      newDed: Object.assign({}, def.newDed, parsed.newDed),
      settingsProfiles: Object.assign({}, def.settingsProfiles, parsed.settingsProfiles),
    });
  } catch (e) { console.warn('state load failed, using defaults', e); return defaultState(); }
}
let saveTimer;
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(LS_KEY, JSON.stringify(STATE)); } catch (e) { console.warn('save failed', e); }
  }, 250);
}

let STATE = loadState();

/* ---------------------------- Aggregation from salary grid ---------------------------- */
function allRows() { return STATE.months.concat(STATE.extraRows); }
function sumCol(col) { return allRows().reduce((a, r) => a + num(r[col]), 0); }
function rowGross(r) { return num(r.basic) + num(r.da) + num(r.hra) + num(r.sfn) + num(r.other); }
function rowTotalDed(r) { return SAL_COLS.slice(5).reduce((a, c) => a + num(r[c]), 0); }
function rowNet(r) { return rowGross(r) - rowTotalDed(r); }

function salaryTotals() {
  const basic = sumCol('basic'), da = sumCol('da'), hra = sumCol('hra'), sfn = sumCol('sfn'), other = sumCol('other');
  const tds = sumCol('tds'), pt = sumCol('pt'), gis = sumCol('gis'), lic = sumCol('lic'), kgid = sumCol('kgid'),
        gpf = sumCol('gpf'), kass = sumCol('kass'), donation = sumCol('donation'), otherDed = sumCol('otherDed');
  const gross = basic + da + hra + sfn + other;
  const basicDaAnnual = basic + da;
  return { basic, da, hra, sfn, other, tds, pt, gis, lic, kgid, gpf, kass, donation, otherDed, gross, basicDaAnnual };
}

function hraExemption() {
  const t = salaryTotals();
  const rentAnnual = num(STATE.hra.rentMonthly) * 12;
  const pctBasicDa = (STATE.hra.isMetro ? 0.5 : 0.4) * t.basicDaAnnual;
  const rentMinus10 = clamp0(rentAnnual - 0.1 * t.basicDaAnnual);
  const exemption = rentAnnual > 0 ? Math.max(0, Math.min(t.hra, rentMinus10, pctBasicDa)) : 0;
  return { exemption, rentAnnual, pctBasicDa, rentMinus10, hraReceived: t.hra };
}

function activeProfile() { return STATE.settingsProfiles[STATE.activeFY] || defaultFY2025(); }

function buildOldDedInputs() {
  const t = salaryTotals();
  const d = STATE.oldDed;
  const hraEx = hraExemption().exemption;
  const sec80CTotal = t.gis + t.lic + t.kgid + t.gpf + num(d.plis) + num(d.tuition) + num(d.homeLoanPrincipal) +
    num(d.taxSavingFD) + num(d.mutualFund) + num(d.sukanya) + num(d.otherSec80C);
  return {
    hraExemption: hraEx, transportSpecial: num(d.transportSpecial), otherU10: num(d.otherU10),
    profTax: t.pt, homeLoanInterest: num(d.homeLoanInterest), otherIncome: num(d.otherIncome),
    sec80C: sec80CTotal, nps80CCD1B: num(d.nps80CCD1B), empNPS80CCD2: num(d.empNPS80CCD2),
    med80DSelf: num(d.med80DSelf), selfSenior: !!d.selfSenior, med80DParent: num(d.med80DParent), parentSenior: !!d.parentSenior,
    preventiveSelf: num(d.preventiveSelf), preventiveParent: num(d.preventiveParent),
    sec80E: num(d.sec80E), sec80DD: num(d.sec80DD), ddSevere: !!d.ddSevere, sec80DDB: num(d.sec80DDB), ddbSenior: !!d.ddbSenior,
    sec80G: num(d.sec80G), sec80U: num(d.sec80U), uSevere: !!d.uSevere, sec80TTA: num(d.sec80TTA), seniorTTB: !!d.seniorTTB,
    otherVIA: num(d.otherVIA),
  };
}
function buildNewDedInputs() {
  return { empNPS80CCD2: num(STATE.newDed.empNPS80CCD2) };
}

function computeBoth() {
  const t = salaryTotals();
  const profile = activeProfile();
  const income = { gross: t.gross, basicDaAnnual: t.basicDaAnnual };
  const oldR = computeRegime(income, buildOldDedInputs(), profile.old);
  const newR = computeRegime(income, buildNewDedInputs(), profile.new);
  return { oldR, newR, t, profile };
}

/* ---------------------------- App shell ---------------------------- */
const TABS = [
  { id: 'profile', label: 'Profile', num: '1' },
  { id: 'salary', label: 'Salary Grid', num: '2' },
  { id: 'oldded', label: 'Old Regime Deductions', num: '3' },
  { id: 'newded', label: 'New Regime', num: '4' },
  { id: 'results', label: 'Results', num: '5' },
  { id: 'itr', label: 'Tax Calculation Statement', num: '6' },
  { id: 'form16', label: 'Form 16', num: '7' },
  { id: 'settings', label: 'Tax Rules / Settings', num: '8' },
];
let activeTab = 'profile';

function renderShell() {
  const app = $('#app');
  app.innerHTML = `
    <div class="topbar">
      <div class="brand">
        <div class="brand-mark">₹</div>
        <div class="brand-text">
          <h1>TaxLedger</h1>
          <p>Income tax calculator for Karnataka Government employees — Old vs New regime, built to stay current</p>
        </div>
      </div>
      <div class="topbar-actions no-print">
        <button class="btn ghost sm" id="btnExport">Export data (.json)</button>
        <button class="btn ghost sm" id="btnImport">Import</button>
        <button class="btn ghost sm" id="btnPrint">Print statement</button>
        <button class="btn danger sm" id="btnReset">Reset all</button>
        <input type="file" id="fileImport" accept=".json" style="display:none;">
      </div>
    </div>
    <div class="ticker" id="ticker"></div>
    <div class="tabs no-print" id="tabs"></div>
    <div id="panels"></div>
    <div class="footer-note no-print">
      TaxLedger runs entirely offline in your browser — your salary &amp; deduction data is stored only on this device (localStorage), never uploaded anywhere.<br>
      Built for general computation guidance, not a substitute for a Chartered Accountant. Verify final figures before filing your return.
    </div>
  `;
  renderTabs();
  renderTicker();
  renderActivePanel();
  wireShellEvents();
}

function renderTabs() {
  const el = $('#tabs');
  el.innerHTML = TABS.map(t => `
    <button class="tab-btn ${t.id === activeTab ? 'active' : ''}" data-tab="${t.id}">
      <span class="num">${t.num}</span>${t.label}
    </button>`).join('');
  $$('.tab-btn', el).forEach(b => b.addEventListener('click', () => { activeTab = b.dataset.tab; renderTabs(); renderActivePanel(); }));
}

function renderTicker() {
  const { oldR, newR } = computeBoth();
  const winner = newR.netTax <= oldR.netTax ? 'new' : 'old';
  const diff = Math.abs(oldR.netTax - newR.netTax);
  $('#ticker').innerHTML = `
    <div class="ticker-side old ${winner === 'old' ? 'winner' : ''}">
      <div class="reg-label"><span class="dot amber"></span>Old Regime</div>
      <div class="amt">${INR(oldR.netTax)}</div>
      <div class="sub">Taxable: ${INR(oldR.taxableIncome)}</div>
    </div>
    <div class="ticker-mid">
      <div class="save-label">${winner === 'new' ? 'New saves' : 'Old saves'}</div>
      <div class="save-amt">${INR(diff)}</div>
    </div>
    <div class="ticker-side new ${winner === 'new' ? 'winner' : ''}">
      <div class="reg-label"><span class="dot teal"></span>New Regime</div>
      <div class="amt">${INR(newR.netTax)}</div>
      <div class="sub">Taxable: ${INR(newR.taxableIncome)}</div>
    </div>
  `;
}

function recalcAndRender() {
  saveState();
  renderTicker();
  if (activeTab === 'results') renderPanelResults();
  if (activeTab === 'itr') renderPanelITR();
  if (activeTab === 'form16') renderPanelForm16();
  if (activeTab === 'salary') updateSalaryTotalsRow();
}

function renderActivePanel() {
  const p = $('#panels');
  if (activeTab === 'profile') return renderPanelProfile(p);
  if (activeTab === 'salary') return renderPanelSalary(p);
  if (activeTab === 'oldded') return renderPanelOldDed(p);
  if (activeTab === 'newded') return renderPanelNewDed(p);
  if (activeTab === 'results') return renderPanelResults(p);
  if (activeTab === 'itr') return renderPanelITR(p);
  if (activeTab === 'form16') return renderPanelForm16(p);
  if (activeTab === 'settings') return renderPanelSettings(p);
}

/* ---------------------------- Generic bind helper ---------------------------- */
function getPath(obj, path) { return path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj); }
function setPath(obj, path, val) {
  const keys = path.split('.'); let o = obj;
  for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]];
  o[keys[keys.length - 1]] = val;
}
function bindInputs(container, onChange) {
  $$('[data-bind]', container).forEach(el => {
    const path = el.dataset.bind;
    const isCheckbox = el.type === 'checkbox';
    const cur = getPath(STATE, path);
    if (isCheckbox) el.checked = !!cur; else if (cur !== undefined && cur !== null) el.value = cur;
    el.addEventListener(isCheckbox ? 'change' : 'input', () => {
      setPath(STATE, path, isCheckbox ? el.checked : (el.dataset.numeric === 'false' ? el.value : num(el.value)));
      recalcAndRender();
      if (onChange) onChange();
    });
  });
}

/* ---------------------------- Shell events ---------------------------- */
function wireShellEvents() {
  $('#btnExport').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(STATE, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `TaxLedger_${(STATE.meta.name || 'data').replace(/\s+/g, '_')}_${STATE.activeFY}.json`;
    a.click();
    showToast('Data exported');
  });
  $('#btnImport').addEventListener('click', () => $('#fileImport').click());
  $('#fileImport').addEventListener('change', (e) => {
    const f = e.target.files[0]; if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        STATE = Object.assign(defaultState(), parsed);
        saveState(); renderShell(); showToast('Data imported');
      } catch (err) { showToast('Import failed — invalid file'); }
    };
    reader.readAsText(f);
  });
  $('#btnPrint').addEventListener('click', () => {
    if (activeTab !== 'itr' && activeTab !== 'form16') { activeTab = 'itr'; renderTabs(); renderActivePanel(); }
    $$('.panel').forEach(p => p.classList.remove('print-active'));
    $(`.panel[data-panel="${activeTab}"]`).classList.add('print-active');
    setTimeout(() => { window.print(); }, 150);
  });
  $('#btnReset').addEventListener('click', () => {
    if (confirm('Reset ALL data (salary, deductions, profile)? Tax rule profiles in Settings will be kept. This cannot be undone.')) {
      const keepProfiles = STATE.settingsProfiles, keepFY = STATE.activeFY;
      STATE = defaultState(); STATE.settingsProfiles = keepProfiles; STATE.activeFY = keepFY;
      saveState(); renderShell(); showToast('All data reset');
    }
  });
}

/* ---------------------------- Panel: Profile ---------------------------- */
function renderPanelProfile(p) {
  const profiles = STATE.settingsProfiles;
  p.innerHTML = `
  <div class="panel active" data-panel="profile">
    <div class="card">
      <h2>Your details</h2>
      <p class="hint">Used in the Tax Calculation Statement, Form 16 and printed headers. Stored locally on this device.</p>
      <div class="grid cols-2">
        <div><label>Full name</label><input data-bind="meta.name" data-numeric="false" placeholder="e.g. Lokesh G. N."></div>
        <div><label>Designation</label><input data-bind="meta.designation" data-numeric="false" placeholder="e.g. Assistant Professor"></div>
        <div><label>Institution / Office</label><input data-bind="meta.institution" data-numeric="false" placeholder="e.g. Govt First Grade College, Chamarajanagar"></div>
        <div><label>Employee / KGID No.</label><input data-bind="meta.empId" data-numeric="false" placeholder="optional"></div>
        <div><label>PAN</label><input data-bind="meta.pan" data-numeric="false" placeholder="ABCDE1234F" style="text-transform:uppercase"></div>
        <div>
          <label>Active financial year (tax rule profile)</label>
          <select id="fySelectProfile"></select>
        </div>
      </div>
    </div>
    <div class="card">
      <h2>How this works</h2>
      <p class="hint" style="margin-bottom:0">
        1. Fill your month-wise salary in <b>Salary Grid</b> — it auto-totals everything.<br>
        2. Enter your investments / deductions in <b>Old Regime Deductions</b> (HRA exemption is calculated automatically there).<br>
        3. Check <b>New Regime</b> — under the new regime almost nothing except standard deduction and employer NPS applies, by law.<br>
        4. <b>Results</b> shows a live Old vs New comparison with a recommendation. The ticker bar at the top updates as you type, anywhere in the app.<br>
        5. <b>Tax Calculation Statement</b> gives you a print-ready figure sheet for your DDO/treasury or your own ITR filing, and <b>Form 16</b> gives the standard Part B annexure layout.<br>
        6. <b>Settings</b> lets you edit tax slabs, rebate limits and caps for next year's Budget changes — or create a brand-new FY profile — without touching any code.
      </p>
    </div>
  </div>`;
  const sel = $('#fySelectProfile');
  sel.innerHTML = Object.keys(profiles).map(k => `<option value="${k}" ${k === STATE.activeFY ? 'selected' : ''}>${profiles[k].label}</option>`).join('');
  sel.addEventListener('change', () => { STATE.activeFY = sel.value; recalcAndRender(); showToast('Switched to ' + profiles[sel.value].label); });
  bindInputs(p);
}

/* ---------------------------- Panel: Salary Grid ---------------------------- */
const SAL_HEADERS_REST = [
  ['sfn', 'Other Allow.'], ['other', 'Other Allow.2'],
  ['tds', 'TDS'], ['pt', 'Prof. Tax'], ['gis', 'GIS/EGIS'], ['lic', 'LIC'], ['kgid', 'KGID'], ['gpf', 'GPF'],
  ['kass', 'KASS'], ['donation', 'Donation'], ['otherDed', 'Other Ded.'],
];
function salaryRowHTML(r) {
  const isMonth = r.type === 'month';
  const daPctCell = isMonth
    ? `<td><input type="number" step="any" data-row="${r.id}" data-col="daPct" value="${r.daPct || 0}"></td>`
    : `<td><input type="number" disabled placeholder="—" title="Lumpsum row — enter DA amount directly"></td>`;
  const daCell = isMonth
    ? `<td class="computed" data-dacell="${r.id}">${INR(r.da)}</td>`
    : `<td><input type="number" step="any" data-row="${r.id}" data-col="da" value="${r.da || 0}"></td>`;
  const hraCell = isMonth
    ? `<td class="computed" data-hracell="${r.id}">${INR(r.hra)}</td>`
    : `<td><input type="number" step="any" data-row="${r.id}" data-col="hra" value="${r.hra || 0}"></td>`;
  const restCells = SAL_HEADERS_REST.map(([c]) => `<td><input type="number" step="any" data-row="${r.id}" data-col="${c}" value="${r[c] || 0}"></td>`).join('');
  const labelCell = r.type === 'extra'
    ? `<td class="month-name">${r.label} <button class="row-del" data-delrow="${r.id}" title="Remove row">✕</button></td>`
    : `<td class="month-name">${r.label}</td>`;
  return `<tr data-rowid="${r.id}">${labelCell}
    <td><input type="number" step="any" data-row="${r.id}" data-col="basic" value="${r.basic || 0}"></td>
    ${daPctCell}${daCell}${hraCell}${restCells}
    <td class="computed" data-grosscell="${r.id}">${INR(rowGross(r))}</td>
    <td class="computed" data-dedcell="${r.id}">${INR(rowTotalDed(r))}</td>
    <td class="computed" data-netcell="${r.id}">${INR(rowNet(r))}</td>
  </tr>`;
}
function renderPanelSalary(p) {
  p.innerHTML = `
  <div class="panel active" data-panel="salary">
    <div class="card">
      <div class="card-head">
        <div><h2>Salary Grid — month-wise</h2><p class="hint">Same layout as your Excel sheet, built for Karnataka Government salary slips — Basic, DA%, HRA%, GIS/EGIS, KGID, GPF, KASS &amp; more.</p></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn sm" id="btnImportXlsx">⇪ Import from Excel</button>
          <button class="btn sm" id="btnAddRow">+ Add row</button>
          <input type="file" id="fileXlsx" accept=".xlsx,.xls" style="display:none">
        </div>
      </div>
      <div class="grid cols-3" style="margin-bottom:14px">
        <div>
          <label>HRA % (applied to Basic Pay, every month)</label>
          <input type="number" step="any" id="hraPctGlobal" value="${STATE.hra.pct || 0}">
        </div>
        <div style="grid-column:span 2">
          <label>&nbsp;</label>
          <p class="hint" style="margin:7px 0 0">One rate for the whole year, as per your office's HRA order (commonly 24% / 16% / 8% of Basic Pay depending on city classification for Karnataka Government employees). It is applied to every regular month row below — change it any time a revised order is issued.</p>
        </div>
      </div>
      <div class="table-wrap">
        <table class="grid-table" id="salTable">
          <thead><tr>
            <th>Month</th><th>Basic</th><th>DA %</th><th>DA</th><th>HRA</th>
            ${SAL_HEADERS_REST.map(([, h]) => `<th>${h}</th>`).join('')}
            <th>Gross Salary</th><th>Total Ded.</th><th>Net</th>
          </tr></thead>
          <tbody id="salBody">
            ${STATE.months.map(salaryRowHTML).join('')}
            ${STATE.extraRows.map(salaryRowHTML).join('')}
          </tbody>
          <tfoot><tr id="salFoot"></tr></tfoot>
        </table>
      </div>
    </div>
    <div class="card">
      <h2>HRA Exemption (auto-calculated, Sec 10(13A))</h2>
      <p class="hint">Lower of: actual HRA received · rent paid minus 10% of (Basic+DA) · 50%/40% of (Basic+DA) for metro/non-metro. Applies only under the Old Regime.</p>
      <div class="grid cols-3">
        <div><label>Rent paid per month (₹)</label><input type="number" data-bind="hra.rentMonthly" value="${STATE.hra.rentMonthly}"></div>
        <div><label>City type</label>
          <select id="hraMetro">
            <option value="0" ${!STATE.hra.isMetro ? 'selected' : ''}>Non-metro (40%)</option>
            <option value="1" ${STATE.hra.isMetro ? 'selected' : ''}>Metro — Delhi/Mumbai/Kolkata/Chennai (50%)</option>
          </select>
        </div>
        <div><label>Computed HRA exemption</label><input value="${INR(hraExemption().exemption)}" disabled style="color:var(--good);font-weight:700;"></div>
      </div>
      <div id="hraDetail" class="hint" style="margin-top:10px"></div>
    </div>
  </div>`;
  updateSalaryTotalsRow();
  renderHraDetail();
  bindInputs(p, renderHraDetail);
  $('#btnAddRow').addEventListener('click', () => {
    STATE.extraRows.push(emptyMonthRow('Arrears / Other ' + (STATE.extraRows.length + 1), 'extra'));
    saveState(); renderPanelSalary(p);
  });
  $('#btnImportXlsx').addEventListener('click', () => $('#fileXlsx').click());
  $('#fileXlsx').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) importSalaryExcel(f, p); });
  $('#salBody').addEventListener('input', (e) => {
    const t = e.target; if (!t.dataset.col) return;
    const row = allRows().find(r => r.id === t.dataset.row);
    if (!row) return;
    row[t.dataset.col] = num(t.value);
    if (t.dataset.col === 'basic' || t.dataset.col === 'daPct') recomputeRowDA(row);
    if (t.dataset.col === 'basic') recomputeRowHRA(row);
    const daCell = $(`[data-dacell="${row.id}"]`); if (daCell) daCell.textContent = INR(row.da);
    const hraCell = $(`[data-hracell="${row.id}"]`); if (hraCell) hraCell.textContent = INR(row.hra);
    $(`[data-grosscell="${row.id}"]`).textContent = INR(rowGross(row));
    $(`[data-dedcell="${row.id}"]`).textContent = INR(rowTotalDed(row));
    $(`[data-netcell="${row.id}"]`).textContent = INR(rowNet(row));
    updateSalaryTotalsRow();
    renderHraDetail();
    recalcAndRender();
  });
  $('#salBody').addEventListener('click', (e) => {
    if (e.target.dataset.delrow) {
      STATE.extraRows = STATE.extraRows.filter(r => r.id !== e.target.dataset.delrow);
      saveState(); renderPanelSalary(p);
    }
  });
  $('#hraMetro').addEventListener('change', (e) => { STATE.hra.isMetro = e.target.value === '1'; recalcAndRender(); renderHraDetail(); });
  $('#hraPctGlobal').addEventListener('input', (e) => {
    STATE.hra.pct = num(e.target.value);
    recomputeAllHRA();
    allRows().forEach(r => { const c = $(`[data-hracell="${r.id}"]`); if (c) c.textContent = INR(r.hra); });
    $$('#salBody tr').forEach(tr => {
      const id = tr.dataset.rowid; const row = allRows().find(r => r.id === id); if (!row) return;
      $(`[data-grosscell="${id}"]`).textContent = INR(rowGross(row));
      $(`[data-netcell="${id}"]`).textContent = INR(rowNet(row));
    });
    updateSalaryTotalsRow(); renderHraDetail(); recalcAndRender();
  });
}
function updateSalaryTotalsRow() {
  const foot = $('#salFoot'); if (!foot) return;
  const t = salaryTotals();
  const totalDed = t.tds + t.pt + t.gis + t.lic + t.kgid + t.gpf + t.kass + t.donation + t.otherDed;
  const restCells = SAL_HEADERS_REST.map(([c]) => `<td>${INR(t[c])}</td>`).join('');
  foot.innerHTML = `<td>Total</td><td>${INR(t.basic)}</td><td>—</td><td>${INR(t.da)}</td><td>${INR(t.hra)}</td>${restCells}<td>${INR(t.gross)}</td><td>${INR(totalDed)}</td><td>${INR(t.gross - totalDed)}</td>`;
}
function renderHraDetail() {
  const box = $('#hraDetail'); if (!box) return;
  const h = hraExemption();
  box.innerHTML = `Annual HRA received: <b style="color:var(--text)">${INR(h.hraReceived)}</b> &nbsp;·&nbsp;
    Rent paid (annual) − 10% of Basic+DA: <b style="color:var(--text)">${INR(h.rentMinus10)}</b> &nbsp;·&nbsp;
    ${STATE.hra.isMetro ? '50%' : '40%'} of Basic+DA: <b style="color:var(--text)">${INR(h.pctBasicDa)}</b>
    &nbsp;→&nbsp; Exempt: <b style="color:var(--good)">${INR(h.exemption)}</b>`;
  const liveInput = $('[data-bind="hra.rentMonthly"]'); // refresh computed exemption display field
  const computedField = liveInput && liveInput.closest('.grid').querySelectorAll('input')[2];
  if (computedField) computedField.value = INR(h.exemption);
}

/* ---------------------------- Excel Import (Karnataka Govt salary sheet format) ---------------------------- */
const HEADER_ALIASES = {
  basic: ['basicpay', 'basic'],
  da: ['da'],
  hra: ['hra'],
  sfn: ['sfn'],
  other: ['otherallowance'],
  gross: ['gross'],
  tds: ['ittds', 'tds', 'incometax'],
  pt: ['pt', 'professionaltax'],
  gis: ['egis', 'gis'],
  lic: ['lic'],
  kgid: ['kgid'],
  gpf: ['gpf'],
  kass: ['kass'],
  donation: ['donationifanyspecify', 'donation'],
  otherDed: ['otherfa', 'other'],
  totDedn: ['totdedn', 'totaldeduction'],
  net: ['net'],
};
function normHeader(s) { return String(s || '').toLowerCase().replace(/[^a-z]/g, ''); }
function matchHeaderField(norm, takenFields) {
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    if (takenFields.has(field)) continue;
    if (aliases.includes(norm)) return field;
  }
  return null;
}
function findCellRight(sheet, range, row, col, maxScan) {
  for (let c = col + 1; c <= Math.min(col + maxScan, range.e.c); c++) {
    const cell = sheet[XLSX.utils.encode_cell({ r: row, c })];
    if (cell && cell.v !== undefined && String(cell.v).trim() !== '') return String(cell.v).trim();
  }
  return '';
}
function findLabelledValue(sheet, range, labelRegex, maxScan) {
  for (let r = range.s.r; r <= range.e.r; r++) {
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })];
      if (cell && typeof cell.v === 'string' && labelRegex.test(cell.v)) {
        return findCellRight(sheet, range, r, c, maxScan || 4);
      }
    }
  }
  return '';
}
function importSalaryExcel(file, panelEl) {
  if (typeof XLSX === 'undefined') { showToast('Excel engine not loaded — open the app via index.html, not a bare file copy'); return; }
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const wb = XLSX.read(reader.result, { type: 'array', cellDates: true });
      let found = null;
      for (const sn of wb.SheetNames) {
        const ws = wb.Sheets[sn];
        if (!ws['!ref']) continue;
        const range = XLSX.utils.decode_range(ws['!ref']);
        outer:
        for (let r = range.s.r; r <= range.e.r; r++) {
          for (let c = range.s.c; c <= range.e.c; c++) {
            const cell = ws[XLSX.utils.encode_cell({ r, c })];
            if (cell && normHeader(cell.v) === 'month') { found = { sheet: ws, sn, range, headerRow: r, headerCol: c }; break outer; }
          }
        }
        if (found) break;
      }
      if (!found) { showToast('Could not find a "MONTH" column header in this file'); return; }
      const { sheet, range, headerRow, headerCol } = found;
      // Build header -> field map, scanning right until a blank header cell
      const colField = {}; const taken = new Set();
      for (let c = headerCol; c <= range.e.c; c++) {
        const cell = sheet[XLSX.utils.encode_cell({ r: headerRow, c })];
        if (!cell || cell.v === undefined || String(cell.v).trim() === '') { if (c > headerCol) break; else continue; }
        const field = matchHeaderField(normHeader(cell.v), taken);
        if (field) { colField[field] = c; taken.add(field); }
      }
      if (colField.basic === undefined) { showToast('Found MONTH column but not Basic Pay — check the sheet layout'); return; }
      const months = [], extraRows = [];
      const hraPctSamples = [];
      const getNum = (r, field) => { if (colField[field] === undefined) return 0; const cell = sheet[XLSX.utils.encode_cell({ r, c: colField[field] })]; return cell && typeof cell.v === 'number' ? cell.v : 0; };
      for (let r = headerRow + 1; r <= range.e.r; r++) {
        const monthCell = sheet[XLSX.utils.encode_cell({ r, c: headerCol })];
        if (!monthCell || monthCell.v === undefined || String(monthCell.v).trim() === '') continue;
        if (typeof monthCell.v === 'string' && /^total$/i.test(monthCell.v.trim())) break;
        const basic = getNum(r, 'basic');
        const rowCommon = {
          sfn: getNum(r, 'sfn'), other: getNum(r, 'other'), tds: getNum(r, 'tds'), pt: getNum(r, 'pt'),
          gis: getNum(r, 'gis'), lic: getNum(r, 'lic'), kgid: getNum(r, 'kgid'), gpf: getNum(r, 'gpf'),
          kass: getNum(r, 'kass'), donation: getNum(r, 'donation'), otherDed: getNum(r, 'otherDed'),
        };
        if (monthCell.v instanceof Date) {
          const da = getNum(r, 'da'), hra = getNum(r, 'hra');
          const daPct = basic > 0 ? +((da / basic) * 100).toFixed(2) : 0;
          if (basic > 0 && hra > 0) hraPctSamples.push((hra / basic) * 100);
          const label = MONTH_NAMES[monthCell.v.getMonth() <= 2 ? monthCell.v.getMonth() + 9 : monthCell.v.getMonth() - 3] + '-' + monthCell.v.getFullYear();
          months.push(Object.assign({ id: uid(), label, type: 'month', basic, daPct, da, hra }, rowCommon));
        } else {
          const label = String(monthCell.v).trim();
          const da = getNum(r, 'da'), hra = getNum(r, 'hra');
          extraRows.push(Object.assign({ id: uid(), label, type: 'extra', basic, daPct: 0, da, hra }, rowCommon));
        }
      }
      if (!months.length && !extraRows.length) { showToast('No data rows found below the header'); return; }
      STATE.months = months;
      STATE.extraRows = extraRows;
      if (hraPctSamples.length) {
        hraPctSamples.sort((a, b) => a - b);
        STATE.hra.pct = +hraPctSamples[Math.floor(hraPctSamples.length / 2)].toFixed(2); // median
      }
      // Best-effort header metadata extraction
      try {
        const inst = findLabelledValue(sheet, range, /institution\s*name/i, 6);
        const namePan = findLabelledValue(sheet, range, /^pay\s*particulars\s*of/i, 8);
        const pan = findLabelledValue(sheet, range, /^pan\b/i, 4);
        const kgidNo = findLabelledValue(sheet, range, /^kgid\b/i, 4);
        if (inst) STATE.meta.institution = inst;
        if (namePan) STATE.meta.name = namePan;
        if (pan) STATE.meta.pan = pan;
        if (kgidNo) STATE.meta.empId = kgidNo;
      } catch (e) { /* metadata is best-effort only */ }
      saveState();
      renderPanelSalary(panelEl);
      renderTicker();
      showToast(`Imported ${months.length} month row(s) and ${extraRows.length} extra row(s)`);
    } catch (err) {
      console.error(err);
      showToast('Import failed — please check the file format');
    }
  };
  reader.readAsArrayBuffer(file);
}

/* ---------------------------- Panel: Old Regime Deductions ---------------------------- */
function fieldRow(label, sub, bindPath, opts = {}) {
  return `<div class="field-row">
    <div class="flabel">${label}${sub ? `<small>${sub}</small>` : ''}</div>
    <input type="${opts.text ? 'text' : 'number'}" step="any" data-bind="${bindPath}" ${opts.text ? 'data-numeric="false"' : ''} placeholder="0">
  </div>`;
}
function toggleRow(label, bindPath) {
  return `<label class="toggle-inline" style="margin:6px 0 10px;"><input type="checkbox" data-bind="${bindPath}"> ${label}</label>`;
}
function renderPanelOldDed(p) {
  const t = salaryTotals();
  const auto80c = t.gis + t.lic + t.kgid + t.gpf;
  p.innerHTML = `
  <div class="panel active" data-panel="oldded">
    <div class="card">
      <h2>Income from House Property</h2>
      ${fieldRow('Home loan interest paid (Sec 24b)', 'Self-occupied: capped at ₹2,00,000', 'oldDed.homeLoanInterest')}
      <div class="section-title">Other income</div>
      ${fieldRow('Other income (FD interest, etc.)', 'Reported under "Income from Other Sources"', 'oldDed.otherIncome')}
      ${fieldRow('Exempt allowance u/s 10(14) — other', 'Any other genuinely exempt allowance, actuals only', 'oldDed.otherU10')}
      ${fieldRow('Transport allowance — specially-abled employee', 'Capped at ₹3,200/month by your settings', 'oldDed.transportSpecial')}
    </div>

    <div class="card">
      <h2>Section 80C / 80CCC / 80CCD(1) — combined cap</h2>
      <p class="hint">GIS, LIC, KGID &amp; GPF are pulled automatically from your Salary Grid: <b style="color:var(--text)">${INR(auto80c)}</b>. Add anything else below.</p>
      ${fieldRow('Postal Life Insurance (PLI)', '', 'oldDed.plis')}
      ${fieldRow('Children tuition fees', '', 'oldDed.tuition')}
      ${fieldRow('Home loan principal repayment', '', 'oldDed.homeLoanPrincipal')}
      ${fieldRow('Tax-saving FD / NSC', '', 'oldDed.taxSavingFD')}
      ${fieldRow('ELSS Mutual Funds', '', 'oldDed.mutualFund')}
      ${fieldRow('Sukanya Samriddhi', '', 'oldDed.sukanya')}
      ${fieldRow('Other 80C investments', '', 'oldDed.otherSec80C')}
      <div class="line total"><span class="l-label">Total 80C (before cap)</span><span class="l-val" id="sec80cLive">${INR(0)}</span></div>
    </div>

    <div class="card">
      <h2>NPS — Sections 80CCD(1B) &amp; 80CCD(2)</h2>
      ${fieldRow('Additional NPS contribution (self), 80CCD(1B)', 'Over and above the 80C limit — capped per Settings', 'oldDed.nps80CCD1B')}
      ${fieldRow('Employer\u2019s NPS contribution, 80CCD(2)', 'Not part of any 80C cap — usually shown in Form 16', 'oldDed.empNPS80CCD2')}
    </div>

    <div class="card">
      <h2>Section 80D — Medical Insurance</h2>
      ${fieldRow('Premium — self &amp; family', '', 'oldDed.med80DSelf')}
      ${toggleRow('I am a senior citizen (cap ₹50,000 instead of ₹25,000)', 'oldDed.selfSenior')}
      ${fieldRow('Preventive health check-up — self', 'Included within the self/family cap above, not extra', 'oldDed.preventiveSelf')}
      ${fieldRow('Premium — parents', '', 'oldDed.med80DParent')}
      ${toggleRow('Parents are senior citizens (cap ₹50,000 instead of ₹25,000)', 'oldDed.parentSenior')}
      ${fieldRow('Preventive health check-up — parents', 'Included within the parents\u2019 cap above, not extra', 'oldDed.preventiveParent')}
    </div>

    <div class="card">
      <h2>Other Chapter VI-A deductions</h2>
      ${fieldRow('80E — Education loan interest', 'No cap, but only for 8 years from start of repayment', 'oldDed.sec80E')}
      ${fieldRow('80DD — Maintenance of disabled dependent', '', 'oldDed.sec80DD')}
      ${toggleRow('Severe disability (80%+) — cap ₹1,25,000 instead of ₹75,000', 'oldDed.ddSevere')}
      ${fieldRow('80DDB — Medical treatment of specified disease', '', 'oldDed.sec80DDB')}
      ${toggleRow('Senior citizen — cap ₹1,00,000 instead of ₹40,000', 'oldDed.ddbSenior')}
      ${fieldRow('80G/80GGA/80GGC — Donations (eligible amount)', 'Enter the amount already after applying 50%/100% eligibility', 'oldDed.sec80G')}
      ${fieldRow('80U — Self disability', '', 'oldDed.sec80U')}
      ${toggleRow('Severe disability (80%+) — cap ₹1,25,000 instead of ₹75,000', 'oldDed.uSevere')}
      ${fieldRow('80TTA/80TTB — Savings/FD interest', '', 'oldDed.sec80TTA')}
      ${toggleRow('Senior citizen — use 80TTB (cap ₹50,000, incl. FD) instead of 80TTA (₹10,000)', 'oldDed.seniorTTB')}
      ${fieldRow('Other Chapter VI-A deduction', '', 'oldDed.otherVIA')}
    </div>
  </div>`;
  bindInputs(p, updateSec80cLive);
  updateSec80cLive();
}
function updateSec80cLive() {
  const el = $('#sec80cLive'); if (!el) return;
  el.textContent = INR(buildOldDedInputs().sec80C);
}

/* ---------------------------- Panel: New Regime ---------------------------- */
function renderPanelNewDed(p) {
  p.innerHTML = `
  <div class="panel active" data-panel="newded">
    <div class="card">
      <h2>New Tax Regime (Section 115BAC) — what's actually allowed</h2>
      <p class="hint">Under the new regime, almost every Chapter VI-A deduction (80C, 80D, 80E, 80G, 80U, 80TTA…), HRA exemption,
      home-loan interest on a self-occupied property, and the professional-tax deduction are <b style="color:var(--bad)">not allowed by law</b>.
      Only these survive: the flat standard deduction, employer's NPS contribution (80CCD(2)), and transport allowance for
      specially-abled employees. This app applies that correctly — you don't need to (and can't) enter 80C/80D figures here.</p>
      ${fieldRow('Employer\u2019s NPS contribution, 80CCD(2)', 'Same figure as Old Regime tab — usually identical, from Form 16', 'newDed.empNPS80CCD2')}
    </div>
    <div class="card">
      <h2 style="color:var(--amber)">A correction from your original Excel sheet</h2>
      <ul class="correction-list">
        <li><b>Home loan interest &amp; Chapter VI-A lines existed on the "NEW Regime" tab</b> of your sheet, capped/summed exactly like the Old Regime tab. Under Section 115BAC these are not permitted (except 80CCD(2)), so this app removes them from the New Regime calculation entirely.</li>
        <li><b>80DD / 80U caps were ₹50,000 flat</b> in your sheet — the correct caps are ₹75,000 (normal disability) and ₹1,25,000 (severe disability, 80%+), now reflected with a toggle.</li>
        <li><b>80DDB had no cap</b> — added ₹40,000 (normal) / ₹1,00,000 (senior citizen) caps with a toggle.</li>
        <li><b>Preventive health check-up was being added on top of the ₹25,000/₹50,000 80D ceiling</b> without limit — it's now correctly included within that same ceiling, as the Income Tax Act requires.</li>
      </ul>
      <p class="hint" style="margin-top:10px;margin-bottom:0">All of this is editable in <b>Settings</b> if your understanding differs — nothing is hard-locked.</p>
    </div>
  </div>`;
  bindInputs(p);
}

/* ---------------------------- Panel: Results ---------------------------- */
function regimeCardHTML(title, cls, r, isOld) {
  const viaLines = isOld ? `
    <div class="line sub"><span class="l-label">80C/80CCC/80CCD(1)</span><span class="l-val">${INR(r.via.sec80C)}</span></div>
    <div class="line sub"><span class="l-label">80CCD(1B) — NPS</span><span class="l-val">${INR(r.via.nps80CCD1B)}</span></div>
    <div class="line sub"><span class="l-label">80D — self/family</span><span class="l-val">${INR(r.via.sec80DSelf)}</span></div>
    <div class="line sub"><span class="l-label">80D — parents</span><span class="l-val">${INR(r.via.sec80DParent)}</span></div>
    <div class="line sub"><span class="l-label">80E / 80DD / 80DDB / 80G / 80U / 80TTA / other</span><span class="l-val">${INR(r.via.sec80E + r.via.sec80DD + r.via.sec80DDB + r.via.sec80G + r.via.sec80U + r.via.sec80TTA + r.via.other)}</span></div>` : '';
  return `<div class="regime-card ${cls}">
    <div class="rhead"><h3>${title}</h3><span class="pill">${INR(r.netTax)}</span></div>
    <div class="rbody">
      <div class="line"><span class="l-label">Gross salary</span><span class="l-val">${INR(r.grossSalary)}</span></div>
      <div class="line"><span class="l-label">Standard deduction</span><span class="l-val">−${INR(r.standardDeduction)}</span></div>
      ${r.exemptions ? `<div class="line"><span class="l-label">Exemptions u/s 10 (HRA etc.)</span><span class="l-val">−${INR(r.exemptions)}</span></div>` : ''}
      ${r.profTax ? `<div class="line"><span class="l-label">Professional tax (Sec 16(iii))</span><span class="l-val">−${INR(r.profTax)}</span></div>` : ''}
      ${r.homeLoanInt ? `<div class="line"><span class="l-label">Home loan interest (Sec 24b)</span><span class="l-val">−${INR(r.homeLoanInt)}</span></div>` : ''}
      ${r.otherIncome ? `<div class="line"><span class="l-label">Other income</span><span class="l-val">+${INR(r.otherIncome)}</span></div>` : ''}
      <div class="line"><span class="l-label">Gross total income</span><span class="l-val">${INR(r.grossTotalIncome)}</span></div>
      <div class="line"><span class="l-label">Chapter VI-A deductions</span><span class="l-val">−${INR(r.chapterVIA)}</span></div>
      ${viaLines}
      ${r.ccd2 ? `<div class="line sub"><span class="l-label">80CCD(2) — employer NPS</span><span class="l-val">−${INR(r.ccd2)}</span></div>` : ''}
      <div class="line total"><span class="l-label">Taxable income</span><span class="l-val">${INR(r.taxableIncome)}</span></div>
      <div class="line"><span class="l-label">Tax on slabs</span><span class="l-val">${INR(r.taxBeforeRebate)}</span></div>
      ${r.rebate ? `<div class="line"><span class="l-label">Rebate u/s 87A</span><span class="l-val">−${INR(r.rebate)}</span></div>` : ''}
      ${r.relief ? `<div class="line"><span class="l-label">Marginal relief</span><span class="l-val">−${INR(r.relief)}</span></div>` : ''}
      <div class="line"><span class="l-label">Health &amp; Education Cess</span><span class="l-val">+${INR(r.cess)}</span></div>
      <div class="line total"><span class="l-label">Total tax payable</span><span class="l-val">${INR(r.netTax)}</span></div>
    </div>
  </div>`;
}
function renderPanelResults(p) {
  p = p || $('.panel[data-panel="results"]')?.parentElement; if (!p) return;
  const { oldR, newR, t } = computeBoth();
  const winner = newR.netTax <= oldR.netTax ? 'New Regime' : 'Old Regime';
  const diff = Math.abs(oldR.netTax - newR.netTax);
  const tdsAlready = t.tds;
  const balOld = oldR.netTax - tdsAlready, balNew = newR.netTax - tdsAlready;
  p.innerHTML = `
  <div class="panel active" data-panel="results">
    <div class="card">
      <h2>Old vs New Regime — full comparison</h2>
      <p class="hint">FY profile: <b style="color:var(--text)">${activeProfile().label}</b>. Gross salary: <b style="color:var(--text)">${INR(t.gross)}</b>. TDS already deducted: <b style="color:var(--text)">${INR(tdsAlready)}</b>.</p>
      <div class="compare-grid">
        ${regimeCardHTML('Old Regime', 'old', oldR, true)}
        ${regimeCardHTML('New Regime', 'new', newR, false)}
      </div>
      <div class="banner">
        <div class="big">${winner} saves you ${INR(diff)}</div>
        <p>Based on the figures entered so far. ${winner} results in lower total tax for this financial year.</p>
      </div>
    </div>
    <div class="card">
      <h2>Balance payable / refund</h2>
      <div class="grid cols-2">
        <div class="line"><span class="l-label">Old Regime — ${balOld >= 0 ? 'tax payable' : 'refund due'}</span><span class="l-val" style="color:${balOld >= 0 ? 'var(--bad)' : 'var(--good)'}">${INR(Math.abs(balOld))}</span></div>
        <div class="line"><span class="l-label">New Regime — ${balNew >= 0 ? 'tax payable' : 'refund due'}</span><span class="l-val" style="color:${balNew >= 0 ? 'var(--bad)' : 'var(--good)'}">${INR(Math.abs(balNew))}</span></div>
      </div>
    </div>
  </div>`;
}

/* ---------------------------- Panel: Income Tax Calculation Statement ---------------------------- */
let itrRegimeChoice = null; // null = auto-recommended
function renderPanelITR(p) {
  p = p || $('.panel[data-panel="itr"]')?.parentElement; if (!p) return;
  const { oldR, newR, t } = computeBoth();
  const recommended = newR.netTax <= oldR.netTax ? 'new' : 'old';
  const choice = itrRegimeChoice || recommended;
  const r = choice === 'old' ? oldR : newR;
  const profile = activeProfile();
  const viaRows = choice === 'old' ? `
    <tr><td>80C / 80CCC / 80CCD(1)</td><td class="amt">${INR(r.via.sec80C)}</td></tr>
    <tr><td>80CCD(1B) — additional NPS</td><td class="amt">${INR(r.via.nps80CCD1B)}</td></tr>
    <tr><td>80D — medical insurance (self + parents)</td><td class="amt">${INR(r.via.sec80DSelf + r.via.sec80DParent)}</td></tr>
    <tr><td>80E — education loan interest</td><td class="amt">${INR(r.via.sec80E)}</td></tr>
    <tr><td>80DD — disabled dependent</td><td class="amt">${INR(r.via.sec80DD)}</td></tr>
    <tr><td>80DDB — medical treatment</td><td class="amt">${INR(r.via.sec80DDB)}</td></tr>
    <tr><td>80G — donations</td><td class="amt">${INR(r.via.sec80G)}</td></tr>
    <tr><td>80U — self disability</td><td class="amt">${INR(r.via.sec80U)}</td></tr>
    <tr><td>80TTA/80TTB — savings/FD interest</td><td class="amt">${INR(r.via.sec80TTA)}</td></tr>
    <tr><td>Other Chapter VI-A</td><td class="amt">${INR(r.via.other)}</td></tr>` : '';
  p.innerHTML = `
  <div class="panel active" data-panel="itr">
    <div class="card no-print">
      <div class="card-head">
        <div><h2>Income Tax Calculation Statement</h2><p class="hint">A clean figure-by-figure statement, suitable for submission to your DDO/treasury. Use "Print statement" in the top bar to save as PDF.</p></div>
        <select id="itrRegimePick" style="max-width:220px">
          <option value="auto" ${!itrRegimeChoice ? 'selected' : ''}>Auto (recommended: ${recommended === 'old' ? 'Old' : 'New'})</option>
          <option value="old" ${itrRegimeChoice === 'old' ? 'selected' : ''}>Old Regime</option>
          <option value="new" ${itrRegimeChoice === 'new' ? 'selected' : ''}>New Regime</option>
        </select>
      </div>
    </div>
    <div class="card" id="itrPrintCard">
      <div style="text-align:center;margin-bottom:16px;">
        <div style="font-family:var(--display);font-size:15px;font-weight:700;text-transform:uppercase;letter-spacing:.3px;">
          Income Tax Calculation Statement for the Financial Year ${fyYearsFromLabel(profile.label)}
        </div>
        <div style="font-family:var(--display);font-size:14px;font-weight:600;margin-top:4px;">
          of Sri/Smt. ${STATE.meta.name || '____________________'}${STATE.meta.designation ? ', ' + STATE.meta.designation : ''}
        </div>
        <div class="hint" style="margin:4px 0">${STATE.meta.institution || ''}</div>
        <div class="hint" style="margin:2px 0">KGID/Emp. No.: ${STATE.meta.empId || '—'} &nbsp;·&nbsp; PAN: ${STATE.meta.pan || '—'} &nbsp;·&nbsp; Regime opted: <b style="color:var(--text)">${choice === 'old' ? 'Old' : 'New'} Regime</b></div>
      </div>
      <table class="itr">
        <tr class="section"><td colspan="2">Salary &amp; Other Income</td></tr>
        <tr><td>Gross salary</td><td class="amt">${INR(r.grossSalary)}</td></tr>
        <tr><td>Less: Standard deduction (Sec 16(ia))</td><td class="amt">−${INR(r.standardDeduction)}</td></tr>
        ${r.exemptions ? `<tr><td>Less: Allowances exempt u/s 10</td><td class="amt">−${INR(r.exemptions)}</td></tr>` : ''}
        ${r.profTax ? `<tr><td>Less: Professional tax (Sec 16(iii))</td><td class="amt">−${INR(r.profTax)}</td></tr>` : ''}
        <tr><td><b>Income chargeable under "Salaries"</b></td><td class="amt"><b>${INR(r.grossIncome)}</b></td></tr>
        <tr><td>Income from house property ${r.homeLoanInt ? '(home loan interest)' : ''}</td><td class="amt">${r.homeLoanInt ? '−' + INR(r.homeLoanInt) : INR(0)}</td></tr>
        <tr><td>Income from other sources</td><td class="amt">${INR(r.otherIncome)}</td></tr>
        <tr class="grand"><td>Gross Total Income</td><td class="amt">${INR(r.grossTotalIncome)}</td></tr>
        <tr class="section"><td colspan="2">Chapter VI-A Deductions</td></tr>
        ${viaRows}
        ${r.ccd2 ? `<tr><td>80CCD(2) — employer's NPS contribution</td><td class="amt">${INR(r.ccd2)}</td></tr>` : ''}
        <tr><td><b>Total deductions</b></td><td class="amt"><b>${INR(r.totalDeduction)}</b></td></tr>
        <tr class="grand"><td>Total Taxable Income</td><td class="amt">${INR(r.taxableIncome)}</td></tr>
        <tr class="section"><td colspan="2">Tax Computation</td></tr>
        <tr><td>Tax on total income</td><td class="amt">${INR(r.taxBeforeRebate)}</td></tr>
        ${r.rebate ? `<tr><td>Rebate u/s 87A</td><td class="amt">−${INR(r.rebate)}</td></tr>` : ''}
        ${r.relief ? `<tr><td>Marginal relief</td><td class="amt">−${INR(r.relief)}</td></tr>` : ''}
        <tr><td>Health &amp; Education Cess (${profile[choice].cessPct}%)</td><td class="amt">+${INR(r.cess)}</td></tr>
        <tr class="grand"><td>Total Tax Liability</td><td class="amt">${INR(r.netTax)}</td></tr>
        <tr><td>TDS already deducted (Form 16/26AS)</td><td class="amt">−${INR(t.tds)}</td></tr>
        <tr class="grand"><td>${r.netTax - t.tds >= 0 ? 'Tax payable' : 'Refund due'}</td><td class="amt" style="color:${r.netTax - t.tds >= 0 ? 'var(--bad)' : 'var(--good)'}">${INR(Math.abs(r.netTax - t.tds))}</td></tr>
      </table>
      <div style="display:flex;justify-content:space-between;margin-top:40px;font-size:12px;">
        <div>Signature of the Employee</div>
        <div>Signature of the DDO</div>
      </div>
    </div>
  </div>`;
  $('#itrRegimePick').addEventListener('change', (e) => {
    itrRegimeChoice = e.target.value === 'auto' ? null : e.target.value;
    renderPanelITR(p);
  });
}
function fyYearsFromLabel(label) {
  const m = label.match(/(\d{4}-\d{2,4})/);
  return m ? m[1] : label;
}
function ayFromLabel(label) {
  const m = label.match(/AY\s*(\d{4}-\d{2,4})/i);
  return m ? m[1] : '';
}

/* ---------------------------- Panel: Form 16 (Part B — standard annexure) ---------------------------- */
let form16RegimeChoice = null;
function renderPanelForm16(p) {
  p = p || $('.panel[data-panel="form16"]')?.parentElement; if (!p) return;
  const { oldR, newR, t } = computeBoth();
  const recommended = newR.netTax <= oldR.netTax ? 'new' : 'old';
  const choice = form16RegimeChoice || recommended;
  const r = choice === 'old' ? oldR : newR;
  const profile = activeProfile();
  const netTaxPayable = clamp0(r.netTax);
  const balance = r.netTax - t.tds;
  const via = r.via || {};
  p.innerHTML = `
  <div class="panel active" data-panel="form16">
    <div class="card no-print">
      <div class="card-head">
        <div><h2>Form 16 — Part B (Annexure)</h2><p class="hint">Standard Income Tax Department Form 16 Part B layout, with every prescribed row — including ones that don't apply to you (shown as NIL).</p></div>
        <select id="form16RegimePick" style="max-width:220px">
          <option value="auto" ${!form16RegimeChoice ? 'selected' : ''}>Auto (recommended: ${recommended === 'old' ? 'Old' : 'New'})</option>
          <option value="old" ${form16RegimeChoice === 'old' ? 'selected' : ''}>Old Regime</option>
          <option value="new" ${form16RegimeChoice === 'new' ? 'selected' : ''}>New Regime</option>
        </select>
      </div>
    </div>
    <div class="card" id="form16PrintCard">
      <div style="text-align:center;margin-bottom:6px;">
        <div style="font-family:var(--display);font-size:15px;font-weight:700;">FORM NO. 16</div>
        <div class="hint">[See rule 31(1)(a)] — PART B (Annexure)</div>
        <div class="hint">Details of Salary Paid and any other income and tax deducted</div>
      </div>
      <table class="itr" style="margin-top:10px">
        <tr><td>Name and address of the Employer</td><td class="amt" style="text-align:left">${STATE.meta.institution || '—'}</td></tr>
        <tr><td>Name and designation of the Employee</td><td class="amt" style="text-align:left">${STATE.meta.name || '—'}${STATE.meta.designation ? ', ' + STATE.meta.designation : ''}</td></tr>
        <tr><td>PAN of the Employee</td><td class="amt" style="text-align:left">${STATE.meta.pan || '—'}</td></tr>
        <tr><td>Employee Reference No. (KGID/Emp. No.)</td><td class="amt" style="text-align:left">${STATE.meta.empId || '—'}</td></tr>
        <tr><td>Assessment Year</td><td class="amt" style="text-align:left">${ayFromLabel(profile.label) || profile.label}</td></tr>
        <tr><td>Period with the Employer</td><td class="amt" style="text-align:left">Whole year</td></tr>
        <tr><td>Regime opted u/s 115BAC</td><td class="amt" style="text-align:left">${choice === 'new' ? 'Yes — New Regime' : 'No — Old Regime'}</td></tr>

        <tr class="section"><td colspan="2">1. Gross Salary</td></tr>
        <tr><td>(a) Salary as per section 17(1)</td><td class="amt">${INR(r.grossSalary)}</td></tr>
        <tr><td>(b) Value of perquisites u/s 17(2) (Form 12BA)</td><td class="amt">NIL</td></tr>
        <tr><td>(c) Profits in lieu of salary u/s 17(3) (Form 12BA)</td><td class="amt">NIL</td></tr>
        <tr class="grand"><td>(d) Total</td><td class="amt">${INR(r.grossSalary)}</td></tr>

        <tr class="section"><td colspan="2">2. Less: Allowances exempt under section 10</td></tr>
        <tr><td>(a) Travel concession/assistance u/s 10(5)</td><td class="amt">NIL</td></tr>
        <tr><td>(b) House Rent Allowance u/s 10(13A)</td><td class="amt">${choice === 'old' ? INR((r.exemptions || 0)) : 'Not applicable (New Regime)'}</td></tr>
        <tr><td>(c) Other allowances/Total</td><td class="amt">NIL</td></tr>

        <tr class="grand"><td>3. Net Salary (1d − 2)</td><td class="amt">${INR(r.grossSalary - (r.exemptions || 0))}</td></tr>

        <tr class="section"><td colspan="2">4. Deductions under section 16</td></tr>
        <tr><td>(a) Standard deduction u/s 16(ia)</td><td class="amt">${INR(r.standardDeduction)}</td></tr>
        <tr><td>(b) Entertainment allowance u/s 16(ii)</td><td class="amt">NIL</td></tr>
        <tr><td>(c) Tax on employment (Professional tax) u/s 16(iii)</td><td class="amt">${choice === 'old' ? INR(r.profTax || 0) : 'Not applicable (New Regime)'}</td></tr>
        <tr class="grand"><td>5. Total deductions u/s 16 [4(a)+(b)+(c)]</td><td class="amt">${INR(r.standardDeduction + (r.profTax || 0))}</td></tr>

        <tr class="grand"><td>6. Income chargeable under the head "Salaries" (3−5)</td><td class="amt">${INR(r.grossIncome)}</td></tr>

        <tr class="section"><td colspan="2">7. Add: Any other income reported by the employee</td></tr>
        <tr><td>(a) Income/(loss) from house property</td><td class="amt">${r.homeLoanInt ? '−' + INR(r.homeLoanInt) : 'NIL'}</td></tr>
        <tr><td>(b) Income under "Other Sources" offered for TDS</td><td class="amt">${r.otherIncome ? INR(r.otherIncome) : 'NIL'}</td></tr>

        <tr class="grand"><td>8. Gross Total Income (6+7)</td><td class="amt">${INR(r.grossTotalIncome)}</td></tr>

        <tr class="section"><td colspan="2">9. Deductions under Chapter VI-A (Gross / Deductible amount)</td></tr>
        ${choice === 'old' ? `
        <tr><td>(a) Sec 80C / 80CCC / 80CCD(1)</td><td class="amt">${INR(via.sec80C)}</td></tr>
        <tr><td>(b) Sec 80CCD(1B)</td><td class="amt">${INR(via.nps80CCD1B)}</td></tr>
        <tr><td>(c) Sec 80CCD(2)</td><td class="amt">${INR(r.ccd2)}</td></tr>
        <tr><td>(d) Sec 80D</td><td class="amt">${INR(via.sec80DSelf + via.sec80DParent)}</td></tr>
        <tr><td>(e) Sec 80E</td><td class="amt">${INR(via.sec80E)}</td></tr>
        <tr><td>(f) Sec 80DD</td><td class="amt">${INR(via.sec80DD)}</td></tr>
        <tr><td>(g) Sec 80DDB</td><td class="amt">${INR(via.sec80DDB)}</td></tr>
        <tr><td>(h) Sec 80G</td><td class="amt">${INR(via.sec80G)}</td></tr>
        <tr><td>(i) Sec 80U</td><td class="amt">${INR(via.sec80U)}</td></tr>
        <tr><td>(j) Sec 80TTA/80TTB</td><td class="amt">${INR(via.sec80TTA)}</td></tr>
        <tr><td>(k) Any other (specify)</td><td class="amt">${INR(via.other)}</td></tr>` : `
        <tr><td>(a)–(k) Chapter VI-A deductions</td><td class="amt">Not applicable (New Regime)</td></tr>
        <tr><td>Sec 80CCD(2) — employer's NPS contribution</td><td class="amt">${INR(r.ccd2)}</td></tr>`}

        <tr class="grand"><td>10. Aggregate of deductible amounts under Chapter VI-A</td><td class="amt">${INR(r.totalDeduction)}</td></tr>

        <tr class="grand"><td>11. Total Taxable Income (8−10)</td><td class="amt">${INR(r.taxableIncome)}</td></tr>

        <tr class="section"><td colspan="2">Tax Computation</td></tr>
        <tr><td>12. Tax on total income</td><td class="amt">${INR(r.taxBeforeRebate)}</td></tr>
        <tr><td>13. Rebate under section 87A</td><td class="amt">${r.rebate ? INR(r.rebate) : 'NIL'}</td></tr>
        <tr><td>13a. Marginal relief</td><td class="amt">${r.relief ? INR(r.relief) : 'NIL'}</td></tr>
        <tr><td>14. Surcharge, wherever applicable</td><td class="amt">NIL</td></tr>
        <tr><td>15. Health and Education Cess (${profile[choice].cessPct}%)</td><td class="amt">${INR(r.cess)}</td></tr>
        <tr class="grand"><td>16. Tax Payable (12−13−13a+14+15)</td><td class="amt">${INR(netTaxPayable)}</td></tr>
        <tr><td>17. Less: Relief under section 89 (attach details)</td><td class="amt">NIL</td></tr>
        <tr class="grand"><td>18. Net Tax Payable (16−17)</td><td class="amt">${INR(netTaxPayable)}</td></tr>
        <tr><td>19. Tax deducted at source u/s 192(1)</td><td class="amt">${INR(t.tds)}</td></tr>
        <tr><td>20. Tax paid by employer on behalf of employee u/s 192(1A)</td><td class="amt">NIL</td></tr>
        <tr class="grand"><td>21. Total tax deducted (19+20)</td><td class="amt">${INR(t.tds)}</td></tr>
        <tr class="grand"><td>${balance >= 0 ? '22. Balance Tax Payable' : '22. Refund Due'}</td><td class="amt" style="color:${balance >= 0 ? 'var(--bad)' : 'var(--good)'}">${INR(Math.abs(balance))}</td></tr>
      </table>
      <p class="hint" style="margin-top:14px">Verification: I, ${STATE.meta.name || '____________________'}, son/daughter of ____________________ working in the capacity of ${STATE.meta.designation || '____________________'} do hereby certify that the information given above is true, complete and correct.</p>
      <div style="display:flex;justify-content:space-between;margin-top:30px;font-size:12px;">
        <div>Place &amp; Date: ____________________</div>
        <div>Signature of the DDO / Designated Officer</div>
      </div>
    </div>
  </div>`;
  $('#form16RegimePick').addEventListener('change', (e) => {
    form16RegimeChoice = e.target.value === 'auto' ? null : e.target.value;
    renderPanelForm16(p);
  });
}

/* ---------------------------- Panel: Settings (tax rules editor) ---------------------------- */
function slabEditorHTML(fyId, regime, slabs) {
  return slabs.map((s, i) => {
    const last = i === slabs.length - 1;
    return `<div class="slab-row">
      <div><span>${i === 0 ? 'From ₹0 up to' : 'Up to'}</span>
        ${last ? `<input value="No limit" disabled>` : `<input type="number" data-bind="settingsProfiles.${fyId}.${regime}.slabs.${i}.upto" value="${s.upto}">`}
      </div>
      <div><span>Rate %</span><input type="number" step="any" data-bind="settingsProfiles.${fyId}.${regime}.slabs.${i}.rate" value="${s.rate}"></div>
      <div>${!last && slabs.length > 1 ? `<button class="btn sm danger" data-delslab="${regime}:${i}">✕</button>` : ''}</div>
    </div>`;
  }).join('');
}
function regimeSettingsHTML(fyId, regime, s, label) {
  const isOld = regime === 'old';
  return `<div class="card">
    <h2>${label}</h2>
    <div class="grid cols-2">
      <div><label>Standard deduction (₹)</label><input type="number" data-bind="settingsProfiles.${fyId}.${regime}.standardDeduction" value="${s.standardDeduction}"></div>
      <div><label>Cess (%)</label><input type="number" step="any" data-bind="settingsProfiles.${fyId}.${regime}.cessPct" value="${s.cessPct}"></div>
    </div>
    <div class="section-title">What's allowed under this regime</div>
    <div class="grid cols-2">
      <label class="toggle-inline"><input type="checkbox" data-bind="settingsProfiles.${fyId}.${regime}.allowExemptions" ${s.allowExemptions ? 'checked' : ''}> HRA / Sec 10 exemptions</label>
      <label class="toggle-inline"><input type="checkbox" data-bind="settingsProfiles.${fyId}.${regime}.allowProfTaxDeduction" ${s.allowProfTaxDeduction ? 'checked' : ''}> Professional tax deduction</label>
      <label class="toggle-inline"><input type="checkbox" data-bind="settingsProfiles.${fyId}.${regime}.allowHomeLoanInterest" ${s.allowHomeLoanInterest ? 'checked' : ''}> Home loan interest (24b)</label>
      <label class="toggle-inline"><input type="checkbox" data-bind="settingsProfiles.${fyId}.${regime}.allowChapterVIA" ${s.allowChapterVIA ? 'checked' : ''}> Chapter VI-A (80C/80D/etc.)</label>
      <label class="toggle-inline"><input type="checkbox" data-bind="settingsProfiles.${fyId}.${regime}.allow80CCD2" ${s.allow80CCD2 ? 'checked' : ''}> Employer NPS — 80CCD(2)</label>
    </div>
    <div class="grid cols-2" style="margin-top:10px">
      <div><label>Home loan interest cap (₹) — used only if enabled above</label><input type="number" data-bind="settingsProfiles.${fyId}.${regime}.homeLoanInterestCap" value="${s.homeLoanInterestCap}"></div>
      <div><label>80CCD(2) cap — % of Basic+DA — used only if enabled above</label><input type="number" step="any" data-bind="settingsProfiles.${fyId}.${regime}.ccd2Pct" value="${s.ccd2Pct}"></div>
    </div>

    <div class="section-title">Tax slabs</div>
    <div id="slabEditor_${regime}">${slabEditorHTML(fyId, regime, s.slabs)}</div>
    <button class="btn sm" data-addslab="${regime}" style="margin-top:6px">+ Add slab</button>

    <div class="section-title">Rebate u/s 87A</div>
    <div class="grid cols-3">
      <div><label>Eligible if taxable income ≤ (₹)</label><input type="number" data-bind="settingsProfiles.${fyId}.${regime}.rebate87A.limit" value="${s.rebate87A.limit}"></div>
      <div><label>Max rebate (₹)</label><input type="number" data-bind="settingsProfiles.${fyId}.${regime}.rebate87A.max" value="${s.rebate87A.max}"></div>
      <div><label>Marginal relief above limit?</label>
        <select data-bind="settingsProfiles.${fyId}.${regime}.rebate87A.marginalRelief" data-numeric="false" id="mr_${regime}">
          <option value="">No</option><option value="yes">Yes</option>
        </select>
      </div>
    </div>
    ${isOld ? `
    <div class="section-title">Chapter VI-A caps</div>
    <div class="grid cols-3">
      <div><label>80C/80CCC/80CCD(1) cap</label><input type="number" data-bind="settingsProfiles.${fyId}.old.cap80CCE" value="${s.cap80CCE}"></div>
      <div><label>80CCD(1B) cap</label><input type="number" data-bind="settingsProfiles.${fyId}.old.capNPS1B" value="${s.capNPS1B}"></div>
      <div><label>80D self/family cap</label><input type="number" data-bind="settingsProfiles.${fyId}.old.cap80DSelf" value="${s.cap80DSelf}"></div>
      <div><label>80D self — senior citizen cap</label><input type="number" data-bind="settingsProfiles.${fyId}.old.cap80DSeniorSelf" value="${s.cap80DSeniorSelf}"></div>
      <div><label>80D parents cap</label><input type="number" data-bind="settingsProfiles.${fyId}.old.cap80DParent" value="${s.cap80DParent}"></div>
      <div><label>80D parents — senior cap</label><input type="number" data-bind="settingsProfiles.${fyId}.old.cap80DSeniorParent" value="${s.cap80DSeniorParent}"></div>
      <div><label>80DD normal cap</label><input type="number" data-bind="settingsProfiles.${fyId}.old.cap80DDNormal" value="${s.cap80DDNormal}"></div>
      <div><label>80DD severe cap</label><input type="number" data-bind="settingsProfiles.${fyId}.old.cap80DDSevere" value="${s.cap80DDSevere}"></div>
      <div><label>80DDB normal cap</label><input type="number" data-bind="settingsProfiles.${fyId}.old.cap80DDBNormal" value="${s.cap80DDBNormal}"></div>
      <div><label>80DDB senior cap</label><input type="number" data-bind="settingsProfiles.${fyId}.old.cap80DDBSenior" value="${s.cap80DDBSenior}"></div>
      <div><label>80U normal cap</label><input type="number" data-bind="settingsProfiles.${fyId}.old.cap80UNormal" value="${s.cap80UNormal}"></div>
      <div><label>80U severe cap</label><input type="number" data-bind="settingsProfiles.${fyId}.old.cap80USevere" value="${s.cap80USevere}"></div>
      <div><label>80TTA cap</label><input type="number" data-bind="settingsProfiles.${fyId}.old.cap80TTA" value="${s.cap80TTA}"></div>
      <div><label>80TTB (senior) cap</label><input type="number" data-bind="settingsProfiles.${fyId}.old.cap80TTB" value="${s.cap80TTB}"></div>
    </div>` : ''}
  </div>`;
}
function renderPanelSettings(p) {
  const profiles = STATE.settingsProfiles;
  const fyId = STATE.activeFY;
  const s = profiles[fyId];
  p.innerHTML = `
  <div class="panel active" data-panel="settings">
    <div class="card">
      <div class="card-head">
        <div><h2>Tax rule profiles by financial year</h2><p class="hint">Every Budget changes a few numbers below. Duplicate the current year, rename it, edit the figures — no code changes, ever.</p></div>
        <div style="display:flex;gap:8px">
          <button class="btn sm" id="btnDupFY">+ New FY from current</button>
          <button class="btn sm danger" id="btnDelFY" ${Object.keys(profiles).length <= 1 ? 'disabled' : ''}>Delete this FY</button>
        </div>
      </div>
      <div class="fy-pills">
        ${Object.keys(profiles).map(k => `<div class="fy-pill ${k === fyId ? 'active' : ''}" data-fy="${k}">${profiles[k].label}</div>`).join('')}
      </div>
      <div><label>Rename current profile label</label><input type="text" data-bind="settingsProfiles.${fyId}.label" data-numeric="false" value="${s.label}"></div>
    </div>
    ${regimeSettingsHTML(fyId, 'old', s.old, 'Old Regime rules')}
    ${regimeSettingsHTML(fyId, 'new', s.new, 'New Regime rules')}
  </div>`;
  $$('.fy-pill').forEach(el => el.addEventListener('click', () => { STATE.activeFY = el.dataset.fy; saveState(); renderPanelSettings(p); renderTicker(); }));
  $('#btnDupFY').addEventListener('click', () => {
    const newLabel = prompt('Label for the new FY profile (e.g. "FY 2026-27 (AY 2027-28)"):', 'New FY Profile');
    if (!newLabel) return;
    const newId = 'fy_' + uid();
    profiles[newId] = JSON.parse(JSON.stringify(profiles[fyId]));
    profiles[newId].label = newLabel;
    STATE.activeFY = newId;
    saveState(); renderPanelSettings(p); renderTicker();
    showToast('New FY profile created — edit slabs below');
  });
  $('#btnDelFY').addEventListener('click', () => {
    if (Object.keys(profiles).length <= 1) return;
    if (!confirm('Delete this FY tax rule profile?')) return;
    delete profiles[fyId];
    STATE.activeFY = Object.keys(profiles)[0];
    saveState(); renderPanelSettings(p); renderTicker();
  });
  ['old', 'new'].forEach(regime => {
    $(`#mr_${regime}`).value = s[regime].rebate87A.marginalRelief ? 'yes' : '';
    $(`#mr_${regime}`).addEventListener('change', (e) => { s[regime].rebate87A.marginalRelief = e.target.value === 'yes'; recalcAndRender(); });
  });
  $$('[data-addslab]').forEach(b => b.addEventListener('click', () => {
    const regime = b.dataset.addslab;
    const slabs = s[regime].slabs;
    const prevUpto = slabs.length >= 2 ? slabs[slabs.length - 2].upto : 0;
    slabs.splice(slabs.length - 1, 0, { upto: prevUpto + 100000, rate: slabs[slabs.length - 1].rate });
    saveState(); renderPanelSettings(p); renderTicker();
  }));
  $$('[data-delslab]').forEach(b => b.addEventListener('click', () => {
    const [regime, idx] = b.dataset.delslab.split(':');
    s[regime].slabs.splice(Number(idx), 1);
    saveState(); renderPanelSettings(p); renderTicker();
  }));
  bindInputs(p);
}

/* ---------------------------- Init ---------------------------- */
document.addEventListener('DOMContentLoaded', () => {
  renderShell();
  if (window.TAXAPP_PWA && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  } else {
    // standalone (file://) build — no manifest/SW
    const link = document.getElementById('manifestLink');
    if (link) link.remove();
  }
});
