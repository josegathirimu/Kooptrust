// Kooptrust cooperative admin web + public "Verify a receipt" page.
// Vanilla JS with hash routing. Screen ids in comments refer to the Kooptrust Screen Design Flow.
// Members use the mobile app (mobile/); nothing here acts on a member's behalf except staff-assisted teller entries.

const $app = document.getElementById('app');
const $overlay = document.getElementById('overlay');
const API = '/api/v1';
let ME = null;                      // /auth/session
let OV = null;                      // /admin/overview (tenant, counts)
const ui = { verify: {}, publicResult: null, publicQuery: '', lastReceipt: null, invite: null };

const store = {
  get token() { try { return sessionStorage.getItem('kt.token'); } catch { return null; } },
  set token(v) { try { v ? sessionStorage.setItem('kt.token', v) : sessionStorage.removeItem('kt.token'); } catch { /* private mode */ } },
};

// ---------- helpers ----------------------------------------------------------------------------------
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (minor, symbol) => `${minor < 0 ? '−' : ''}${symbol} ${(Math.abs(minor) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const money = (minor) => fmt(minor, ME?.tenant.symbol ?? '');
const dt = (iso) => iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const short = (h, n = 8) => h ? `${h.slice(0, n)}…${h.slice(-n)}` : '—';
const toMinor = (v) => Math.round(Number(String(v).replace(/[, ]/g, '')) * 100);
const ext = (url, label) => url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${label}</a>` : '';
const assetAmt = (v) => String(v ?? '').replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');
const can = (perm) => !!ME?.permissions.includes(perm);
const lower = (s) => String(s || '').replaceAll('_', ' ').toLowerCase();

async function api(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (auth && store.token) headers.Authorization = `Bearer ${store.token}`;
  const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && auth && store.token) { store.token = null; ME = null; render(); }
  if (!res.ok) throw Object.assign(new Error(data?.error?.message || `Request failed (${res.status})`), { code: data?.error?.code, status: res.status });
  return data;
}

const ICON = {
  shield: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z"/><path d="m9 12 2 2 4-4"/></svg>',
  clock: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  alert: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5v.01"/></svg>',
};

const chip = (cls, label) => `<span class="chip ${cls}"><i></i>${esc(label)}</span>`;
const testChip = () => '<span class="chip test">TESTNET</span>';
const simChip = () => '<span class="chip sim">SIMULATED</span>';

const PAY = {
  AWAITING_PAYMENT: ['warn', 'Awaiting payment'], PENDING_CONFIRMATION: ['info', 'Confirming on testnet'], CONFIRMED: ['ok', 'Confirmed'],
  UNDERPAID: ['err', 'Underpaid'], OVERPAID: ['err', 'Overpaid'], LATE: ['err', 'Late payment'], WRONG_ASSET: ['err', 'Wrong asset'],
  EXPIRED: ['', 'Quote expired'], FAILED: ['err', 'Failed'], LEDGER_EXCEPTION: ['err', 'Ledger exception'], REFUND_DUE: ['warn', 'Refund due'],
};
const payChip = (i) => chip(PAY[i.status]?.[0] ?? '', (i.delayed ? 'Delayed · ' : '') + (PAY[i.status]?.[1] ?? i.status));

function seal(status, { mini = false, anchoredAt = null } = {}) {
  const m = {
    ANCHORED: ['anchored', ICON.shield, 'Verified record · Anchored', anchoredAt ? `Sealed ${dt(anchoredAt)}` : 'Sealed on Stellar testnet'],
    PENDING: ['pending', ICON.clock, 'On-chain pending', 'Usually sealed within a minute'],
    FAILED: ['failed', ICON.alert, 'Anchor failed · retrying', 'The entry is safe; only the seal is delayed'],
    MISMATCH: ['failed', ICON.alert, 'Does not match its seal', 'Changed after it was sealed'],
  }[status] || ['pending', ICON.clock, 'On-chain pending', ''];
  if (mini) return `<span class="seal mini ${m[0]}">${m[1].replace(/width="20" height="20"/, 'width="14" height="14"')}${{ ANCHORED: 'Anchored', PENDING: 'Pending', FAILED: 'Failed' }[status] || 'Pending'}</span>`;
  return `<button class="seal ${m[0]}" data-act="explain-seal" data-status="${status}">${m[1]}<span>${m[2]}<small>${m[3]}</small></span></button>`;
}

function toast(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`; el.textContent = msg;
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), kind === 'err' ? 6500 : 3500);
}

/** Confirmation dialog: one-sentence restatement, optional required reason. Resolves to the reason / true / null. */
function dialog({ title, body = '', reason = false, confirm = 'Confirm', danger = false, cancel = 'Cancel' }) {
  return new Promise((resolve) => {
    $overlay.innerHTML = `<div class="dialog" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <h2>${esc(title)}</h2><div class="stack-sm">${body}</div>
      ${reason ? '<label class="field">Reason (required)<textarea class="input" id="dlg-reason" placeholder="Why are you doing this?"></textarea></label>' : ''}
      <div class="row" style="justify-content:flex-end">${cancel ? `<button class="btn outline" data-x="0">${esc(cancel)}</button>` : ''}<button class="btn ${danger ? 'danger' : 'primary'}" data-x="1">${esc(confirm)}</button></div></div>`;
    $overlay.hidden = false;
    const close = (v) => { $overlay.hidden = true; $overlay.innerHTML = ''; resolve(v); };
    $overlay.onclick = (e) => {
      if (e.target === $overlay) return close(null);
      const x = e.target.closest('[data-x]')?.dataset.x;
      if (x === '0') return close(null);
      if (x === '1') {
        if (!reason) return close(true);
        const v = document.getElementById('dlg-reason').value.trim();
        if (!v) { document.getElementById('dlg-reason').focus(); return toast('Please give a reason.', 'err'); }
        close(v);
      }
    };
    ($overlay.querySelector('#dlg-reason') || $overlay.querySelector('[data-x="1"]')).focus();
  });
}

// ---------- top bar + shell --------------------------------------------------------------------------------
function topbar() {
  const el = document.getElementById('user-nav');
  const coops = ME?.memberships.filter((m) => m.role !== 'MEMBER') || [];
  el.innerHTML = `<a href="#/verify" class="${location.hash.startsWith('#/verify') ? 'on' : ''}">Verify a receipt</a>${ME
    ? `${coops.length > 1 ? `<select id="coop-switch" aria-label="Cooperative">${coops.map((m) => `<option value="${m.id}" ${m.id === ME.membershipId ? 'selected' : ''}>${esc(m.cooperative)} · ${esc(m.roleLabel)}</option>`).join('')}</select>` : ''}
       <a href="#/admin">${esc(ME.user.fullName)} · ${esc(ME.roleLabel)}</a><button data-act="logout">Sign out</button>`
    : '<a href="#/login">Staff sign in</a>'}`;
}

function shell(active, content) {
  const nav = [['h', 'Overview'], ['Dashboard', '#/admin', 'dashboard.read'], ['Members', '#/admin/members', 'member.read'],
    ['h', 'Money'], ['Teller', '#/admin/teller', 'teller.post'], ['Finance · Journal', '#/admin/journal', 'transaction.read'], ['Payments log', '#/admin/payments', 'payment.read', OV?.payments.exceptions],
    ['h', 'Trust'], ['On-chain audit', '#/admin/audit', 'audit.read', OV?.anchor.failed], ['Audit log', '#/admin/audit-log', 'auditlog.read']];
  const items = nav.filter(([l, , perm]) => l === 'h' || can(perm));
  const visible = items.filter(([l], i) => l !== 'h' || (items[i + 1] && items[i + 1][0] !== 'h'));
  const initials = ME.tenant.shortName.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return `<div class="shell"><nav class="sidebar" aria-label="Modules">
    <img src="/assets/kooptrust-logo.png" alt="Kooptrust">
    <div class="coop"><div class="mark">${esc(initials)}</div><div><b>${esc(ME.tenant.shortName)}</b><span>${esc(ME.tenant.country)} · ${esc(ME.tenant.currency)}</span></div></div>
    <div class="nav">${visible.map(([l, href, , n]) => l === 'h' ? `<span class="head">${href}</span>` : `<a href="${href}" class="${l === active ? 'on' : ''}">${l}${n ? `<span class="count">${n}</span>` : ''}</a>`).join('')}</div>
    <p class="muted" style="margin-top:auto;font-size:13px;padding:0 8px">Signed in as <b>${esc(ME.user.fullName)}</b><br>${esc(ME.roleLabel)}</p>
  </nav><main class="main">${OV && !OV.stellarReady ? `<div class="alert err">${ICON.alert}<span><b>The Stellar connection is not configured on this server.</b> Ledger work continues; anchoring and crypto payments are paused.</span></div>` : ''}${content}</main></div>`;
}

const noAccess = (what) => shell('', `<div class="card empty"><h2>No permission</h2><p style="margin-top:8px">Your role (${esc(ME.roleLabel)}) cannot open ${esc(what)}. Ask your cooperative admin if you need access.</p></div>`);

const txTable = (rows, { member = true } = {}) => rows.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Receipt</th><th>Type</th>${member ? '<th>Member</th>' : ''}<th>Method</th><th class="amt">Amount</th><th>Audit seal</th></tr></thead><tbody>
  ${rows.map((t) => `<tr class="click" data-href="#/admin/journal/${t.id}"><td class="nowrap">${dt(t.postedAt)}</td><td class="nowrap"><b>${esc(t.receiptNo)}</b></td><td>${esc(t.typeLabel)}${t.reversesId ? ' ' + chip('warn', 'Reversal') : ''}</td>${member ? `<td>${esc(t.memberName || '—')}</td>` : ''}
    <td>${esc(t.methodLabel)}${t.method === 'STELLAR_TESTNET' ? ' ' + testChip() : ''}</td><td class="amt">${money(t.amountMinor)}</td><td>${seal(t.anchorStatus, { mini: true })}</td></tr>`).join('')}
  </tbody></table></div>` : '<div class="empty">No transactions yet.</div>';

// ---------- G-02 Log in (web) ---------------------------------------------------------------------------------
async function vLogin() {
  return `<div class="public" style="max-width:460px"><img src="/assets/kooptrust-logo.png" alt="Kooptrust">
    <div><span class="eyebrow">Cooperative staff</span><h1>Sign in</h1><p class="muted" style="margin-top:6px">For treasurers, tellers, auditors and admins. Members sign in with the Kooptrust mobile app.</p></div>
    <form class="card stack" data-form="login" autocomplete="on">
      <label class="field">Work email<input class="input" name="email" type="email" autocomplete="username" required autofocus></label>
      <label class="field">Password<input class="input" name="password" type="password" autocomplete="current-password" required></label>
      <button class="btn cta lg" type="submit">Sign in</button>
    </form>
    <p class="muted" style="font-size:13px">After 5 wrong attempts the account is locked for 15 minutes.</p></div>`;
}

// ---------- A-01 Dashboard ------------------------------------------------------------------------------
async function vDashboard() {
  const a = OV.anchor, p = OV.payments;
  const alerts = [];
  if (a.failed && can('audit.read')) alerts.push(`<a class="alert err" href="#/admin/audit" style="text-decoration:none">${ICON.alert}<span><b>${a.failed} record${a.failed > 1 ? 's' : ''} could not be anchored.</b> The ledger is unaffected. Open On-chain audit to retry.</span></a>`);
  if (p.exceptions && can('payment.read')) alerts.push(`<a class="alert warn" href="#/admin/payments" style="text-decoration:none">${ICON.alert}<span><b>${p.exceptions} payment${p.exceptions > 1 ? 's need' : ' needs'} a decision.</b> Nothing was credited. Open the Payments log to resolve.</span></a>`);
  if (!a.reconciled) alerts.push(`<div class="alert err">${ICON.alert}<span><b>Audit register mismatch:</b> ${a.transactions} transactions vs ${a.events} audit events.</span></div>`);
  const acc = OV.accounts;
  return shell('Dashboard', `
    <div class="page-head"><div><span class="eyebrow">A-01 · Dashboard</span><h1>Good day, ${esc(ME.user.fullName.split(' ')[0])}</h1><p>${esc(ME.tenant.name)} keeps its books in ${esc(ME.tenant.currency)}. Every posted transaction is sealed with a hash on Stellar; crypto payments are reconciled to the ledger.</p></div></div>
    ${alerts.join('')}
    <div class="tiles">
      <div class="tile dark"><span class="label">Total member savings</span><span class="value">${money(OV.totals.savingsMinor)}</span><span class="sub">${OV.totals.members} members</span></div>
      <div class="tile"><span class="label">Loans outstanding</span><span class="value">${money(OV.totals.loansMinor)}</span><span class="sub">derived from the ledger</span></div>
      <div class="tile"><span class="label">Records anchored</span><span class="value">${a.anchored} of ${a.transactions}</span><span class="sub">${a.pending} pending · ${a.failed} failed</span></div>
      <div class="tile"><span class="label">Crypto payments confirmed</span><span class="value">${p.confirmed}</span><span class="sub">${p.exceptions} in exception · ${p.total} total</span></div>
    </div>
    <div class="card tight"><div class="spread" style="padding:18px 22px"><h3>Recent transactions</h3>${can('transaction.read') ? '<a href="#/admin/journal">Open journal</a>' : ''}</div>${txTable(OV.recent)}</div>
    ${acc ? `<div class="card stack"><div class="spread"><h3>Stellar accounts</h3>${testChip()}</div>
      <dl class="kv">${[['Treasury (receives payments)', acc.treasury], ['Anchor (seals records)', acc.anchor], [`${OV.asset.code} test asset issuer`, acc.issuer]].filter(([, x]) => x).map(([l, x]) => `<dt>${l}</dt><dd><span class="mono">${x.publicKey}</span> · ${ext(x.url, 'View on explorer')}</dd>`).join('')}
        <dt>On/off-ramp</dt><dd>${esc(OV.ramp.provider)} ${simChip()} · 1 ${esc(OV.asset.code)} = ${money(OV.ramp.rateMinorPerAsset)} · fee ${money(OV.ramp.feeMinor)}</dd></dl>
      <p class="muted">Member wallets are created on members' own phones. This server holds no member keys.</p></div>` : ''}`);
}

// ---------- A-02 Members / A-03 Add member -------------------------------------------------------------------
async function vMembers() {
  const members = await api('/admin/members');
  const inv = ui.invite;
  const status = { ACTIVE: ['ok', 'Active'], INVITED: ['info', 'Invited'], SUSPENDED: ['warn', 'Suspended'] };
  return shell('Members', `
    <div class="page-head"><div><span class="eyebrow">A-02 · Members</span><h1>Members</h1><p>Members sign in to the mobile app with their phone number and a 6-digit PIN. A new member needs a one-time invitation code to set their PIN.</p></div></div>
    ${inv ? `<div class="alert ok" style="align-items:center"><span style="flex:1"><b>Invitation for ${esc(inv.memberNo)} (${esc(inv.phone)})</b><br>Give this code to the member. It works once and expires in 7 days. It will not be shown again.</span>
      <span style="font:800 26px var(--display);letter-spacing:0.12em">${esc(inv.inviteCode)}</span><button class="btn outline sm" data-act="copy" data-v="${esc(inv.inviteCode)}">Copy</button><button class="btn outline sm" data-act="dismiss-invite">Done</button></div>` : ''}
    <div class="grid2" style="grid-template-columns:${can('member.create') ? 'minmax(0,2fr) minmax(0,1fr)' : '1fr'}">
      <div class="card tight"><div class="table-wrap"><table><thead><tr><th>Member ID</th><th>Name</th><th>Phone</th><th>Status</th><th>Wallet</th><th class="amt">Savings</th><th class="amt">Loans</th><th></th></tr></thead><tbody>
        ${members.map((m) => `<tr><td class="nowrap"><b>${esc(m.memberNo)}</b></td><td>${esc(m.fullName)}</td><td class="nowrap">${esc(m.phone)}</td><td>${chip(...(status[m.status] || ['', m.status]))}</td><td>${m.hasWallet ? chip('ok', 'On phone') : '<span class="muted">Not set up</span>'}</td>
          <td class="amt">${money(m.savingsMinor)}</td><td class="amt">${money(m.loans.reduce((s, l) => s + l.balanceMinor, 0))}</td>
          <td>${can('member.create') ? `<button class="btn outline sm" data-act="reinvite" data-id="${m.id}" data-name="${esc(m.fullName)}">${m.status === 'INVITED' ? 'New invitation' : 'Reset PIN'}</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div></div>
      ${can('member.create') ? `<form class="card stack" data-form="add-member"><span class="eyebrow">A-03</span><h3>Add member</h3>
        <label class="field">Full name<input class="input" name="fullName" required minlength="3" autocomplete="off"></label>
        <label class="field">Phone number<input class="input" name="phone" inputmode="tel" placeholder="${esc(ME.tenant.phonePrefix)} 7XX XXX XXX" required autocomplete="off"></label>
        <button class="btn primary" type="submit">Add and create invitation</button>
        <span class="muted" style="font-size:13px">Full KYC capture (ID, photo, signature) is part of the next phase.</span></form>` : ''}
    </div>`);
}

// ---------- A-14 Teller desk ----------------------------------------------------------------------------
async function vTeller() {
  if (!can('teller.post')) return noAccess('the teller desk');
  const members = (await api('/admin/members')).filter((m) => m.status !== 'SUSPENDED');
  const r = ui.lastReceipt;
  return shell('Teller', `
    <div class="page-head"><div><span class="eyebrow">A-14 · Teller desk</span><h1>Record a transaction</h1><p>Cash, bank and ${esc(ME.tenant.mobileMoneyLabel)} transactions settle off-chain. Each one is still sealed: its hash is anchored on Stellar, never the member's details.</p></div></div>
    <div class="grid2">
      <form class="card stack" data-form="teller">
        <label class="field">Member<select class="input" name="memberId">${members.map((m) => `<option value="${m.id}" data-loan="${m.loans.find((l) => l.balanceMinor > 0)?.id || ''}">${esc(m.fullName)} · ${esc(m.memberNo)} · savings ${money(m.savingsMinor)}</option>`).join('')}</select></label>
        <label class="field">Transaction type<select class="input" name="type"><option value="DEPOSIT">Savings deposit</option><option value="CONTRIBUTION">Monthly contribution</option><option value="SHARE_PURCHASE">Share purchase</option><option value="WITHDRAWAL">Withdrawal</option><option value="LOAN_REPAYMENT">Loan repayment</option></select></label>
        <label class="field">Amount<div class="amount-input"><span>${esc(ME.tenant.symbol)}</span><input name="amount" inputmode="decimal" placeholder="0.00" autocomplete="off" required></div></label>
        <label class="field">Method<select class="input" name="method"><option value="CASH">Cash at office</option><option value="MOBILE_MONEY">${esc(ME.tenant.mobileMoneyLabel)}</option><option value="BANK_TRANSFER">Bank transfer</option></select></label>
        <button class="btn cta lg" type="submit">Post transaction</button>
      </form>
      <div class="stack">${r ? `<div class="receipt"><div class="spread"><span class="eyebrow">A-15 · Receipt</span><b>${esc(r.receiptNo)}</b></div>
          <span class="big">${money(r.amountMinor)}</span>
          <div class="line"><span>Type</span><span>${esc(r.typeLabel)}</span></div><div class="line"><span>Member</span><span>${esc(r.memberName)}</span></div>
          <div class="line"><span>Method</span><span>${esc(r.methodLabel)}</span></div><div class="line"><span>Time</span><span>${dt(r.postedAt)}</span></div>
          <div class="line"><span>Recorded by</span><span>${esc(r.recordedBy)}</span></div><hr>${seal(r.anchorStatus, { anchoredAt: r.anchoredAt })}
          <a class="btn outline" href="#/admin/journal/${r.id}">Open journal entry</a></div>` : '<div class="card empty">The receipt appears here after you post.<br>It starts as “On-chain pending” and becomes “Anchored” within about 20 seconds.</div>'}</div>
    </div>`);
}

// ---------- A-26 Journal / A-27 Journal entry ---------------------------------------------------------------
async function vJournal() {
  if (!can('transaction.read')) return noAccess('the journal');
  const txs = await api('/admin/transactions');
  return shell('Finance · Journal', `
    <div class="page-head"><div><span class="eyebrow">A-26 · Journal</span><h1>Journal</h1><p>Every posted entry is immutable. Corrections are new reversing entries. Open an entry to see its proof and verify it.</p></div></div>
    <div class="card tight">${txTable(txs)}</div>`);
}

function checksBlock(checks, showHashes) {
  return checks.map((c) => `<div class="check ${c.ok === false ? 'bad' : c.ok == null ? 'unknown' : ''}"><div class="badge">${c.ok === false ? '✕' : c.ok == null ? '?' : '✓'}</div><div><b>${esc(c.label)}</b><span>${esc(c.detail)}</span>
    ${showHashes && c.ok === false && c.expected ? `<div class="mono muted">committed&nbsp;${esc(c.expected)}<br>now&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;${esc(c.actual)}</div>` : ''}</div></div>`).join('');
}

function verifyBlock(v) {
  if (!v) return '';
  const verdict = {
    VERIFIED: ['ok', 'Verified', 'This record matches its proof on Stellar testnet. It has not been changed since it was posted.'],
    MISMATCH: ['bad', 'Does not match', 'This record no longer matches the proof that was committed when it was posted. It has been changed outside the application. Escalate to your auditor.'],
    PENDING: ['wait', 'Not sealed yet', 'The record matches its committed hash, but the hash has not been anchored on Stellar yet.'],
    ANCHOR_FAILED: ['wait', 'Seal delayed', 'Anchoring failed and will be retried. The ledger entry itself is unaffected.'],
    CHAIN_UNAVAILABLE: ['wait', 'Could not reach Stellar', 'Local checks passed, but the on-chain check could not be completed. Try again.'],
  }[v.status] || ['wait', v.status, ''];
  return `<div class="stack-sm"><div class="verdict ${verdict[0]}">${verdict[0] === 'ok' ? ICON.shield : ICON.alert}<div><h2>${verdict[1]}</h2><p>${verdict[2]}</p></div></div>
    ${checksBlock(v.checks, true)}<span class="muted" style="font-size:13px">Checked ${dt(v.checkedAt)}</span></div>`;
}

async function vJournalEntry(id) {
  const t = await api(`/admin/transactions/${id}`);
  const v = ui.verify[id];
  const b = t.batch;
  return shell('Finance · Journal', `
    <div class="page-head"><div><a href="#/admin/journal">← Journal</a><br><span class="eyebrow">A-27 · Journal entry</span><h1>${esc(t.receiptNo)} · ${esc(t.typeLabel)}</h1>
      <p>${dt(t.postedAt)} · ${esc(t.methodLabel)} · recorded by ${esc(t.recordedBy || '—')}${t.memberName ? ` for ${esc(t.memberName)}` : ''}</p></div>
      <div class="row">${seal(v?.status === 'MISMATCH' ? 'MISMATCH' : t.anchorStatus, { anchoredAt: t.anchoredAt })}</div></div>
    ${t.reverses ? `<div class="alert info">This entry reverses <a href="#/admin/journal/${t.reverses.id}">${esc(t.reverses.receiptNo)}</a>. Both entries are kept and each has its own seal.</div>` : ''}
    ${t.reversedBy ? `<div class="alert warn">Reversed by <a href="#/admin/journal/${t.reversedBy.id}">${esc(t.reversedBy.receiptNo)}</a>. Nothing was deleted.</div>` : ''}
    <div class="grid2">
      <div class="stack">
        <div class="card stack"><div class="spread"><h3>Entry</h3><span style="font:750 24px var(--display);color:var(--forest)">${money(t.amountMinor)}</span></div>
          <div class="table-wrap"><table><thead><tr><th>Ledger account</th><th class="amt">Debit</th><th class="amt">Credit</th></tr></thead><tbody>
            ${t.lines.map((l) => `<tr><td>${esc(l.account)} · ${esc(l.accountName)}</td><td class="amt">${l.debitMinor ? money(l.debitMinor) : ''}</td><td class="amt">${l.creditMinor ? money(l.creditMinor) : ''}</td></tr>`).join('')}</tbody></table></div>
          <dl class="kv"><dt>Reference</dt><dd>${esc(t.reference || '—')}</dd>
            ${t.settlementTxHash ? `<dt>Settled on</dt><dd>${testChip()} Stellar testnet · ${esc(assetAmt(t.settlementAssetAmount))} ${esc(t.settlementAsset)}<br><span class="mono">${esc(t.settlementTxHash)}</span><br>${ext(t.settlementUrl, 'View payment on explorer')}${can('payment.read') && t.paymentIntentId ? ` · <a href="#/admin/payments/${t.paymentIntentId}">Open payment</a>` : ''}</dd>`
              : '<dt>Settlement</dt><dd>Off-chain (cash, bank or mobile money). Only the audit hash is anchored on-chain; this is not a Stellar payment.</dd>'}</dl>
          ${can('transaction.reverse') && !t.reversedBy && t.type !== 'REVERSAL' ? `<div><button class="btn danger sm" data-act="reverse" data-id="${t.id}" data-receipt="${esc(t.receiptNo)}">Reverse this entry</button></div>` : ''}</div>
        <div class="card stack"><h3>Verify this record</h3><p class="muted">Re-hashes the record as it is in the database now, walks its Merkle proof, and compares the result with the root stored on Stellar testnet.</p>
          <div class="row"><button class="btn primary" data-act="verify" data-id="${t.id}">Verify this record</button>${can('audit.read') ? `<button class="btn outline" data-act="proof-pack" data-id="${t.id}" data-receipt="${esc(t.receiptNo)}">Download proof pack</button>` : ''}</div>
          ${verifyBlock(v)}</div>
      </div>
      <div class="stack">
        <div class="card stack"><div class="spread"><h3>On-chain anchor</h3>${testChip()}</div>
          <dl class="kv"><dt>Proof format</dt><dd>${esc(t.audit?.schema || '—')}</dd><dt>Record hash</dt><dd class="mono">${esc(t.audit?.eventHash || '—')}</dd>
            ${b ? `<dt>Batch</dt><dd>${b.leafCount} record${b.leafCount > 1 ? 's' : ''} · this is leaf ${t.audit.leafIndex + 1} · ${chip(b.status === 'ANCHORED' ? 'ok' : b.status === 'FAILED' ? 'err' : 'warn', b.status)}</dd>
            <dt>Merkle root</dt><dd class="mono">${esc(b.merkleRoot)}</dd><dt>Stellar transaction</dt><dd>${b.status === 'ANCHORED' ? `<span class="mono">${esc(b.stellarTxHash)}</span><br>${ext(b.explorerUrl, 'View on Stellar explorer')} · ledger ${b.stellarLedger ?? '—'}` : '<span class="muted">Not confirmed on-chain yet</span>'}</dd>
            <dt>Anchored</dt><dd>${dt(b.anchoredAt)}</dd>${b.lastError ? `<dt>Last error</dt><dd style="color:var(--err-fg)">${esc(b.lastError)}</dd>` : ''}` : '<dt>Batch</dt><dd>Waiting for the next anchoring run (every 20 seconds).</dd>'}</dl>
          <details><summary class="link">What exactly is hashed? (kept off-chain)</summary><pre class="code" style="margin-top:10px">${esc(JSON.stringify(t.canonicalEvent, null, 2))}</pre>
            <p class="muted" style="margin-top:8px">Member and loan references are opaque internal ids. Only the 32-byte Merkle root goes on Stellar; names, phone numbers and KYC data never do.</p></details></div>
      </div>
    </div>`);
}

// ---------- A-33 Payments log ---------------------------------------------------------------------------
async function vPayments() {
  if (!can('payment.read')) return noAccess('the payments log');
  const [intents, ev, ramp] = await Promise.all([api('/admin/payments'), api('/admin/payment-events'), api('/admin/ramp-orders')]);
  return shell('Payments log', `
    <div class="page-head"><div><span class="eyebrow">A-33 · Payments log</span><h1>Crypto payments</h1><p>Each payment has three separate states: the payment itself, its ledger posting, and the on-chain audit seal. Anything that does not validate is parked here and never credited silently.</p></div>${testChip()}</div>
    <div class="card tight"><div style="padding:18px 22px"><h3>Payment intents</h3></div>${intents.length ? `<div class="table-wrap"><table><thead><tr><th>Created</th><th>Reference</th><th>Member</th><th>Purpose</th><th class="amt">To credit</th><th class="amt">Asset due</th><th>Payment</th><th>Ledger entry</th><th>Seal</th></tr></thead><tbody>
      ${intents.map((i) => `<tr class="click" data-href="#/admin/payments/${i.id}"><td class="nowrap">${dt(i.createdAt)}</td><td class="mono">${esc(i.memo)}</td><td>${esc(i.memberName)}</td><td>${i.purpose === 'LOAN_REPAYMENT' ? 'Loan repayment' : 'Contribution'}</td>
        <td class="amt">${money(i.amountMinor)}</td><td class="amt">${esc(assetAmt(i.assetAmount))} ${esc(i.assetCode)}</td><td>${payChip(i)}</td><td>${i.ledger ? `<b>${esc(i.ledger.receiptNo)}</b>` : '<span class="muted">Not posted</span>'}</td><td>${i.ledger ? seal(i.ledger.anchorStatus, { mini: true }) : '—'}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">No crypto payments yet. They appear here when a member pays from the mobile app.</div>'}</div>
    <div class="card tight"><div style="padding:18px 22px"><h3>Confirmation events from Stellar</h3><p class="muted">Each on-chain payment operation is processed once. Repeat deliveries are counted and ignored.</p></div>
      ${ev.events.length ? `<div class="table-wrap"><table><thead><tr><th>Processed</th><th>Operation id</th><th>Reference</th><th class="amt">Received</th><th>Outcome</th><th>Stellar tx</th><th>Deliveries</th></tr></thead><tbody>
      ${ev.events.map((e) => { const d = ev.deliveries.filter((x) => x.source_event_id === e.source_event_id); const dup = d.filter((x) => x.result === 'DUPLICATE_IGNORED').length;
        return `<tr><td class="nowrap">${dt(e.processed_at)}</td><td class="mono">${esc(e.source_event_id)}</td><td class="mono">${esc(e.memo || '— none —')}</td><td class="amt">${esc(assetAmt(e.amount))} ${esc(e.asset_code)}</td>
        <td>${chip(e.outcome === 'CONFIRMED' ? 'ok' : 'err', lower(e.outcome))}</td><td>${ext(e.explorer_url, short(e.tx_hash, 6))}</td>
        <td>${d.length} received${dup ? ` · ${chip('info', `${dup} duplicate${dup > 1 ? 's' : ''} ignored`)}` : ''}</td></tr>`; }).join('')}
      </tbody></table></div>` : '<div class="empty">No confirmation events yet.</div>'}</div>
    <div class="card tight"><div class="spread" style="padding:18px 22px"><div><h3>On-ramp / off-ramp orders</h3><p class="muted">Provider: ${esc(OV.ramp.provider)}. No live provider is connected in this phase: these records show where one will sit. No local currency moved.</p></div>${simChip()}</div>
      ${ramp.length ? `<div class="table-wrap"><table><thead><tr><th>Time</th><th>Order</th><th>Kind</th><th class="amt">Local currency</th><th class="amt">Asset</th><th>Status</th><th>Testnet tx</th></tr></thead><tbody>
      ${ramp.map((o) => `<tr><td class="nowrap">${dt(o.created_at)}</td><td class="mono">${esc(o.id)}</td><td>${o.kind === 'ONRAMP' ? 'On-ramp (member buys asset)' : 'Off-ramp (convert to local currency)'}</td><td class="amt">${money(o.fiat_minor)}</td><td class="amt">${esc(assetAmt(o.asset_amount))} ${esc(o.asset_code)}</td><td>${simChip()}</td><td>${ext(o.explorer_url, short(o.stellar_tx_hash, 6))}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">No ramp orders yet.</div>'}</div>`);
}

const NEXT_STEP = {
  AWAITING_PAYMENT: 'Waiting for the member to send the exact amount with the reference before the quote expires.',
  PENDING_CONFIRMATION: 'The member\'s wallet submitted the payment. Waiting for Stellar to confirm it.',
  CONFIRMED: 'Payment confirmed and credited.',
  EXPIRED: 'The quote ran out before a payment was seen. The member can request a new quote.',
  FAILED: 'The payment did not go through. Nothing was credited.',
  REFUND_DUE: 'Marked for refund.',
};

function intentTracker(i) {
  const labels = ['Quote', 'Payment sent', 'Confirmed on testnet', 'Posted to ledger', 'Sealed on-chain'];
  let done = 0, blocked = false;
  if (i.status === 'PENDING_CONFIRMATION') done = 2;
  else if (i.status === 'CONFIRMED') done = i.ledger?.anchorStatus === 'ANCHORED' ? 5 : 4;
  else if (i.status === 'AWAITING_PAYMENT') done = 1;
  else { done = i.receivedAmount != null ? 2 : 1; blocked = true; }
  return `<div class="tracker">${labels.map((l, n) => `<div class="step ${n < done ? 'done' : n === done ? (blocked ? 'blocked' : 'now') : ''}"><div class="bar"></div>${l}</div>`).join('')}</div>`;
}

async function vPayment(id) {
  if (!can('payment.read')) return noAccess('payments');
  const i = await api(`/admin/payments/${id}`);
  const canCredit = ['UNDERPAID', 'OVERPAID', 'LATE'].includes(i.status);
  return shell('Payments log', `
    <div class="page-head"><div><a href="#/admin/payments">← Payments log</a><br><span class="eyebrow">Payment ${esc(i.memo)}</span><h1>${i.purpose === 'LOAN_REPAYMENT' ? 'Loan repayment' : 'Contribution'} · ${money(i.amountMinor)}</h1><p>${esc(i.memberName)} · ${esc(i.memberNo)} · created ${dt(i.createdAt)}</p></div><div class="row">${testChip()}${payChip(i)}</div></div>
    <div class="card stack">${intentTracker(i)}<div class="alert ${i.status === 'CONFIRMED' ? 'ok' : i.isException || i.status === 'FAILED' ? 'err' : 'info'}"><span>${esc(i.statusReason || NEXT_STEP[i.status] || '')}</span></div></div>
    ${i.isException ? `<div class="card stack"><h3>Resolve this exception</h3><p class="muted">Nothing has been credited. Choose what to do; a reason is required and the decision is logged.</p>
      ${can('payment.resolve') ? `<div class="row">${canCredit ? `<button class="btn primary" data-act="resolve" data-id="${i.id}" data-action="CREDIT_RECEIVED">Credit the value actually received</button>` : ''}<button class="btn danger" data-act="resolve" data-id="${i.id}" data-action="REFUND">Mark for refund</button></div>
      <p class="muted" style="font-size:13px">A refund is recorded for follow-up; returning the asset on-chain is part of the next phase.</p>` : '<div class="alert info">Your role can view this exception. A Treasurer or Cooperative Admin must resolve it.</div>'}</div>` : ''}
    <div class="grid2">
      <div class="card stack"><h3>Payment instruction (quote)</h3><dl class="kv">
        <dt>Network</dt><dd>${testChip()} Stellar ${esc(i.network)}</dd><dt>Asset</dt><dd>${esc(i.assetCode)} · issuer <span class="mono">${esc(short(i.assetIssuer, 6))}</span></dd>
        <dt>Amount due</dt><dd>${esc(assetAmt(i.assetAmount))} ${esc(i.assetCode)}</dd><dt>Received</dt><dd>${i.receivedAmount ? esc(assetAmt(i.receivedAmount)) : '—'}</dd>
        <dt>Destination</dt><dd class="mono">${esc(i.destination)}</dd><dt>Reference (memo)</dt><dd class="mono">${esc(i.memo)}</dd>
        <dt>Rate ${simChip()}</dt><dd>1 ${esc(i.assetCode)} = ${money(i.rateMinorPerAsset)} · fee ${money(i.feeMinor)} · quote ${esc(i.quoteId)}</dd><dt>Quote expires</dt><dd>${dt(i.quoteExpiresAt)}</dd>
        <dt>Paid from</dt><dd class="mono">${esc(i.payerAccount || '—')}</dd>
        <dt>Stellar transaction</dt><dd>${i.stellarTxHash ? `<span class="mono">${esc(i.stellarTxHash)}</span><br>${ext(i.explorerUrl, 'View on Stellar explorer')}` : '—'}</dd>
        ${i.resolution ? `<dt>Resolution</dt><dd>${esc(lower(i.resolution))} by ${esc(i.resolvedBy)}: “${esc(i.resolvedReason)}”</dd>` : ''}</dl></div>
      <div class="stack">
        <div class="card stack"><h3>Mapped ledger entry</h3>${i.ledger ? `<dl class="kv"><dt>Receipt</dt><dd><a href="#/admin/journal/${i.ledger.id}"><b>${esc(i.ledger.receiptNo)}</b></a></dd><dt>Type</dt><dd>${esc(i.ledger.typeLabel)}</dd><dt>Credited</dt><dd>${money(i.ledger.amountMinor)}</dd><dt>Posted</dt><dd>${dt(i.ledger.postedAt)}</dd><dt>Audit seal</dt><dd>${seal(i.ledger.anchorStatus, { mini: true })}</dd></dl>`
          : '<p class="muted">No ledger entry. A payment is posted only after it is confirmed on Stellar and passes every check.</p>'}</div>
        <div class="card stack"><h3>Confirmation events</h3>${i.events.length ? i.events.map((e) => `<div class="check ${e.outcome === 'CONFIRMED' ? '' : 'bad'}"><div class="badge">${e.outcome === 'CONFIRMED' ? '✓' : '!'}</div><div><b>${esc(e.outcome.replaceAll('_', ' '))} · op ${esc(e.source_event_id)}</b><span>${esc(e.detail)}</span></div></div>`).join('') : '<p class="muted">Nothing received yet.</p>'}</div>
      </div>
    </div>`);
}

// ---------- A-34 On-chain audit -----------------------------------------------------------------------------
async function vAudit() {
  if (!can('audit.read')) return noAccess('the on-chain audit');
  const a = await api('/admin/audit');
  const s = a.stats;
  return shell('On-chain audit', `
    <div class="page-head"><div><span class="eyebrow">A-34 · On-chain audit</span><h1>On-chain audit</h1><p>Record hashes are grouped into a Merkle batch and only the 32-byte root is written to Stellar testnet. Anchoring runs every 20 seconds and never changes a ledger entry.</p></div>
      ${can('audit.anchor') ? '<button class="btn cta" data-act="anchor-now">Anchor pending records now</button>' : ''}</div>
    <div class="tiles">
      <div class="tile dark"><span class="label">Anchored</span><span class="value">${s.anchored}</span><span class="sub">of ${s.transactions} posted transactions</span></div>
      <div class="tile"><span class="label">Pending</span><span class="value">${s.pending}</span><span class="sub">waiting for the next run</span></div>
      <div class="tile"><span class="label">Failed</span><span class="value" style="${s.failed ? 'color:var(--err-fg)' : ''}">${s.failed}</span><span class="sub">retried automatically</span></div>
      <div class="tile"><span class="label">Register check</span><span class="value">${s.reconciled ? 'Matched' : 'Mismatch'}</span><span class="sub">${s.transactions} transactions · ${s.events} audit events</span></div>
    </div>
    <form class="card row" data-form="audit-verify"><div style="flex:1;min-width:240px"><h3>Verify a transaction</h3><p class="muted">Enter a receipt number to check it against its on-chain proof.</p></div><input class="input" name="receipt" placeholder="e.g. ${esc(ME.tenant.code)}-20261001-0001" style="width:280px" required><button class="btn primary" type="submit">Find and verify</button></form>
    ${a.queue.length ? `<div class="card tight"><div style="padding:18px 22px"><h3>Pending and failed queue</h3></div>${txTable(a.queue)}</div>` : ''}
    <div class="card tight"><div style="padding:18px 22px"><h3>Anchor batches</h3></div>${a.batches.length ? `<div class="table-wrap"><table><thead><tr><th>Created</th><th>Records</th><th>Merkle root</th><th>Status</th><th>Stellar testnet transaction</th><th>Ledger</th><th>Attempts</th><th></th></tr></thead><tbody>
      ${a.batches.map((b) => `<tr><td class="nowrap">${dt(b.createdAt)}</td><td>${b.leafCount}</td><td class="mono">${esc(short(b.merkleRoot, 10))}</td><td>${chip(b.status === 'ANCHORED' ? 'ok' : b.status === 'FAILED' ? 'err' : 'warn', b.status === 'ANCHORED' ? 'Anchored' : b.status === 'FAILED' ? 'Failed' : 'Submitting')}${b.lastError ? `<br><span class="muted" style="font-size:12.5px">${esc(b.lastError.slice(0, 90))}</span>` : ''}</td>
        <td>${b.explorerUrl ? ext(b.explorerUrl, `<span class="mono">${esc(short(b.stellarTxHash, 10))}</span>`) : '—'}</td><td>${b.stellarLedger ?? '—'}</td><td>${b.attempts}</td><td>${b.status !== 'ANCHORED' && can('audit.anchor') ? `<button class="btn outline sm" data-act="retry-batch" data-id="${b.id}">Retry</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">No batches yet.</div>'}</div>`);
}

// ---------- A-52 Audit log -------------------------------------------------------------------------------------
async function vAuditLog() {
  if (!can('auditlog.read')) return noAccess('the audit log');
  const rows = await api('/admin/audit-log');
  return shell('Audit log', `
    <div class="page-head"><div><span class="eyebrow">A-52 · Audit log</span><h1>Audit log</h1><p>Who did what, and when. Entries cannot be edited from the application.</p></div></div>
    <div class="card tight"><div class="table-wrap"><table><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Record</th><th>Detail</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td class="nowrap">${dt(r.at)}</td><td>${esc(r.actor)}</td><td>${esc(lower(r.action))}</td><td class="mono">${esc(r.entity || '')}${r.entity_id ? ` ${esc(short(r.entity_id, 6))}` : ''}</td><td style="max-width:420px;overflow-wrap:anywhere">${esc((r.detail || '').slice(0, 200))}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Nothing logged yet.</td></tr>'}
    </tbody></table></div></div>`);
}

// ---------- G-07 Verify a receipt (public) --------------------------------------------------------------------
async function vVerify(receipt) {
  if (receipt && ui.publicQuery !== receipt) { ui.publicQuery = receipt; ui.publicResult = await api(`/public/verify/${encodeURIComponent(receipt)}`, { auth: false }); }
  if (!receipt) { ui.publicQuery = ''; ui.publicResult = null; }
  const r = ui.publicResult;
  const head = { VERIFIED: ['ok', 'Verified', 'This receipt is genuine and has not been changed since it was sealed.'], PENDING: ['wait', 'Pending anchoring', 'This receipt exists and matches its record, but it has not been sealed on the public ledger yet. Check again in a minute.'],
    ANCHOR_FAILED: ['wait', 'Seal delayed', 'This receipt exists, but sealing it on the public ledger is delayed. Check again shortly.'], MISMATCH: ['bad', 'Mismatch', 'The cooperative’s record no longer matches the proof sealed on the public ledger. Contact the cooperative.'],
    NOT_FOUND: ['wait', 'Not found', 'No receipt with that number exists. Check the number and try again.'], CHAIN_UNAVAILABLE: ['wait', 'Try again', 'The public ledger could not be reached just now.'] }[r?.status];
  return `<div class="public"><img src="/assets/kooptrust-logo.png" alt="Kooptrust">
    <div><span class="eyebrow">G-07 · Public page</span><h1>Verify a receipt</h1><p class="muted" style="margin-top:6px">Enter the receipt number printed on a Kooptrust receipt. We check it against a proof sealed on the Stellar network. No personal details are shown.</p></div>
    <form class="card row" data-form="public-verify"><input class="input" name="receipt" value="${esc(ui.publicQuery)}" placeholder="Receipt number, e.g. UMJ-20261001-0001" style="flex:1;min-width:220px" required><button class="btn cta" type="submit">Verify</button></form>
    ${r ? `<div class="verdict ${head[0]}">${head[0] === 'ok' ? ICON.shield : ICON.alert}<div><h2>${head[1]}</h2><p>${head[2]}</p></div></div>` : ''}
    ${r && r.status !== 'NOT_FOUND' ? `<div class="card stack"><dl class="kv"><dt>Cooperative</dt><dd>${esc(r.cooperative)}</dd><dt>Receipt</dt><dd>${esc(r.receiptNo)}</dd><dt>Type</dt><dd>${esc(r.typeLabel)}</dd><dt>Amount</dt><dd>${fmt(r.amountMinor, r.symbol)}</dd><dt>Date</dt><dd>${dt(r.postedAt)}</dd>
      <dt>Network</dt><dd>${testChip()} ${esc(r.network)}</dd>${r.anchor?.explorerUrl ? `<dt>Stellar transaction</dt><dd><span class="mono">${esc(r.anchor.stellarTxHash)}</span><br>${ext(r.anchor.explorerUrl, 'View on Stellar explorer')} · sealed ${dt(r.anchor.anchoredAt)}</dd>` : ''}</dl>
      ${checksBlock(r.checks, false)}</div>` : ''}
    <p class="muted" style="font-size:13px">Records are currently sealed on the Stellar test network.</p></div>`;
}

// ---------- router ------------------------------------------------------------------------------------------
const ROUTES = [
  [/^\/login$/, vLogin, false, true], [/^\/verify$/, vVerify, false, true], [/^\/verify\/(.+)$/, vVerify, false, true],
  [/^\/admin$/, vDashboard, true], [/^\/admin\/members$/, vMembers, false], [/^\/admin\/teller$/, vTeller, false], [/^\/admin\/journal$/, vJournal, true], [/^\/admin\/journal\/([^/]+)$/, vJournalEntry, true],
  [/^\/admin\/payments$/, vPayments, true], [/^\/admin\/payments\/([^/]+)$/, vPayment, true], [/^\/admin\/audit$/, vAudit, true], [/^\/admin\/audit-log$/, vAuditLog, true],
];
let current = { live: false }, renderSeq = 0;

async function loadSession() {
  if (!store.token) { ME = null; OV = null; return; }
  try { ME = await api('/auth/session'); } catch { ME = null; OV = null; return; }
  if (ME.role === 'MEMBER') { store.token = null; ME = null; throw new Error('Members sign in with the Kooptrust mobile app.'); }
  OV = await api('/admin/overview');
}

async function render({ silent = false } = {}) {
  const pathname = location.hash.replace(/^#/, '') || '/admin';
  const match = ROUTES.map(([re, fn, live, pub]) => ({ m: re.exec(pathname), fn, live, pub })).find((r) => r.m);
  if (!match) { location.hash = '#/admin'; return; }
  const seq = ++renderSeq;
  try {
    await loadSession();
    if (!match.pub && !ME) { location.hash = '#/login'; return; }
    if (pathname === '/login' && ME) { location.hash = '#/admin'; return; }
    const html = await match.fn(...match.m.slice(1).map(decodeURIComponent));
    if (seq !== renderSeq) return;
    const scroll = window.scrollY;
    const open = silent && $app.querySelector('details[open]');
    $app.innerHTML = html;
    if (silent) { window.scrollTo(0, scroll); if (open) $app.querySelectorAll('details').forEach((d) => { d.open = true; }); } else window.scrollTo(0, 0);
    current = { live: match.live };
    topbar();
  } catch (err) {
    if (seq !== renderSeq || silent) return;
    topbar();
    $app.innerHTML = `<div class="public"><div class="alert err">${ICON.alert}<span><b>Couldn’t load this page.</b> ${esc(err.message)}</span></div><button class="btn outline" data-act="reload">Try again</button></div>`;
  }
}
window.addEventListener('hashchange', () => render());
setInterval(() => {
  if (!current.live || !$overlay.hidden || document.hidden || !ME) return;
  if (document.activeElement?.matches('input, textarea, select')) return;
  render({ silent: true });
}, 5000);

// ---------- actions -----------------------------------------------------------------------------------------
const busy = async (el, fn) => {
  if (el?.disabled) return;
  const label = el?.textContent;
  if (el) { el.disabled = true; el.textContent = 'Working…'; }
  try { await fn(); } catch (err) { toast(err.message, 'err'); } finally { if (el?.isConnected) { el.disabled = false; el.textContent = label; } }
};

const ACTS = {
  reload: () => render(),
  logout: async () => { try { await api('/auth/logout', { method: 'POST' }); } catch { /* already signed out */ } store.token = null; ME = null; ui.lastReceipt = null; ui.invite = null; location.hash = '#/login'; render(); },
  'explain-seal': async (d) => {
    const text = { ANCHORED: 'This record was sealed on a public ledger (the Stellar test network). It cannot be changed without detection. Only a fingerprint of the record is stored there, never a member’s name or details.',
      PENDING: 'The transaction is safely recorded. Its fingerprint is waiting to be sealed on the public ledger, which usually takes under a minute.',
      FAILED: 'The transaction is recorded and the money is safe. Only the public seal is delayed; the system keeps retrying.',
      MISMATCH: 'This record was sealed on the public ledger, but what is stored now is different from what was sealed. Someone changed it outside the application. Escalate to your auditor.' }[d.status];
    await dialog({ title: 'What does this seal mean?', body: `<p>${text}</p>`, confirm: 'Got it', cancel: null });
  },
  verify: (d, el) => busy(el, async () => { const v = ui.verify[d.id] = await api(`/admin/transactions/${d.id}/verify`); await render({ silent: true }); toast(v.status === 'VERIFIED' ? 'Verified against Stellar testnet.' : `Result: ${lower(v.status)}`, v.status === 'VERIFIED' ? 'ok' : 'err'); }),
  'proof-pack': (d, el) => busy(el, async () => {
    const pack = await api(`/admin/transactions/${d.id}/proof-pack`);
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' })), download: `proof-${d.receipt}.json` });
    a.click(); URL.revokeObjectURL(a.href);
  }),
  reverse: async (d, el) => {
    const reason = await dialog({ title: `Reverse ${d.receipt}?`, body: '<p>A new reversing entry will be posted and linked to this one. The original entry is kept and nothing is deleted.</p>', reason: true, confirm: 'Post reversal', danger: true });
    if (reason) await busy(el, async () => { const r = await api(`/admin/transactions/${d.id}/reverse`, { method: 'POST', body: { reason } }); toast(`Reversal posted as ${r.receiptNo}.`); location.hash = `#/admin/journal/${r.id}`; });
  },
  'anchor-now': (d, el) => busy(el, async () => {
    const { results } = await api('/admin/audit/anchor-now', { method: 'POST' });
    await render({ silent: true });
    if (!results.length) return toast('Nothing to anchor: every record is already sealed.', 'info');
    const bad = results.filter((r) => r.status !== 'ANCHORED');
    toast(bad.length ? (bad[0].message || `Anchoring failed: ${bad[0].error}`) : `Anchored ${results.length} batch${results.length > 1 ? 'es' : ''} on Stellar testnet.`, bad.length ? 'err' : 'ok');
  }),
  'retry-batch': (d, el) => busy(el, async () => { const r = await api(`/admin/audit/batches/${d.id}/retry`, { method: 'POST' }); await render({ silent: true }); toast(r.status === 'ANCHORED' ? 'Batch anchored on Stellar testnet.' : (r.message || `Still failing: ${r.error}`), r.status === 'ANCHORED' ? 'ok' : 'err'); }),
  resolve: async (d, el) => {
    const credit = d.action === 'CREDIT_RECEIVED';
    const reason = await dialog({ title: credit ? 'Credit the value received?' : 'Mark this payment for refund?', body: `<p>${credit ? 'The local-currency value of what actually arrived (at the quoted rate, less the fee) will be posted to the ledger once.' : 'Nothing will be credited. The payment is recorded as refund due.'}</p>`, reason: true, confirm: credit ? 'Credit received value' : 'Mark for refund', danger: !credit });
    if (reason) await busy(el, async () => { await api(`/admin/payments/${d.id}/resolve`, { method: 'POST', body: { action: d.action, reason } }); await render({ silent: true }); toast('Exception resolved and logged.'); });
  },
  reinvite: async (d, el) => {
    const ok = await dialog({ title: `New invitation for ${d.name}?`, body: '<p>Any earlier unused invitation stops working. The member uses the new code in the mobile app to set a new PIN.</p>', confirm: 'Create invitation' });
    if (ok) await busy(el, async () => { ui.invite = await api(`/admin/members/${d.id}/invitation`, { method: 'POST' }); await render(); });
  },
  'dismiss-invite': () => { ui.invite = null; render({ silent: true }); },
  copy: async (d) => { try { await navigator.clipboard.writeText(d.v); toast('Copied.'); } catch { toast('Copy failed. Select the text and copy it manually.', 'err'); } },
};

document.addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]');
  if (act && !$overlay.contains(act)) { if (act.tagName === 'A') e.preventDefault(); ACTS[act.dataset.act]?.(act.dataset, act); return; }
  const row = e.target.closest('tr[data-href]');
  if (row && !e.target.closest('a, button')) location.hash = row.dataset.href;
});
document.addEventListener('change', async (e) => {
  if (e.target.id !== 'coop-switch') return;
  try { await api('/auth/switch', { method: 'POST', body: { membershipId: e.target.value } }); ui.lastReceipt = null; ui.invite = null; ui.verify = {}; location.hash = '#/admin'; await render(); } catch (err) { toast(err.message, 'err'); }
});

const FORMS = {
  login: async (f) => {
    const r = await api('/auth/staff/login', { method: 'POST', auth: false, body: { email: f.get('email'), password: f.get('password'), device: 'admin-web' } });
    store.token = r.token; location.hash = '#/admin'; await render();
  },
  'add-member': async (f, form) => {
    const r = await api('/admin/members', { method: 'POST', body: { fullName: f.get('fullName'), phone: f.get('phone') } });
    ui.invite = r; form.reset(); toast(`Member ${r.memberNo} added.`); await render();
  },
  teller: async (f, form) => {
    const amountMinor = toMinor(f.get('amount'));
    if (!(amountMinor > 0)) throw new Error('Enter an amount greater than zero.');
    const sel = form.querySelector('[name=memberId]').selectedOptions[0];
    const type = f.get('type');
    if (type === 'LOAN_REPAYMENT' && !sel.dataset.loan) throw new Error('This member has no outstanding loan.');
    const ok = await dialog({ title: 'Post this transaction?', body: `<p>You are recording a <b>${esc(form.querySelector('[name=type]').selectedOptions[0].text.toLowerCase())}</b> of <b>${money(amountMinor)}</b> for <b>${esc(sel.text.split(' · ')[0])}</b>.</p>`, confirm: 'Post' });
    if (!ok) return;
    form.dataset.key ||= crypto.randomUUID();                 // double-submit protection
    const r = await api('/admin/teller/transactions', { method: 'POST', body: { memberId: f.get('memberId'), type, loanId: type === 'LOAN_REPAYMENT' ? sel.dataset.loan : null, amountMinor, method: f.get('method'), idempotencyKey: form.dataset.key } });
    delete form.dataset.key;
    ui.lastReceipt = await api(`/admin/transactions/${r.id}`);
    toast(`Posted. Receipt ${r.receiptNo}.`); await render();
  },
  'audit-verify': async (f) => { location.hash = `#/verify/${encodeURIComponent(String(f.get('receipt')).trim())}`; },
  'public-verify': async (f) => { const r = String(f.get('receipt')).trim(); ui.publicQuery = ''; if (location.hash === `#/verify/${encodeURIComponent(r)}`) await render(); else location.hash = `#/verify/${encodeURIComponent(r)}`; },
};

document.addEventListener('submit', async (e) => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  const btn = form.querySelector('[type=submit]');
  if (btn?.disabled) return;
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Working…'; }
  try { await FORMS[form.dataset.form](new FormData(form), form, btn); } catch (err) { toast(err.message, 'err'); }
  finally { if (btn?.isConnected) { btn.disabled = false; btn.textContent = label; } }
});

render();
