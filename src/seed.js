// First-run data: two cooperatives (Kenya and Nigeria) to prove that country, currency and rates are
// per-cooperative configuration, not code. People are fictional.
// Staff passwords and member invitation codes are generated randomly and written ONCE to
// data/initial-credentials.txt (git-ignored). Nothing secret is hard-coded here.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { config } from './config.js';
import { postTransaction } from './ledger/ledger.js';
import { createStaff, createInvitation } from './auth/service.js';
import { randomPassword } from './auth/security.js';

/** Stable UUID from a name, so seeding is repeatable. */
export const sid = (name) => {
  const h = createHash('sha256').update(`kooptrust:${name}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

export const TENANTS = [
  {
    code: 'UMJ', name: 'Umoja Savings SACCO', shortName: 'Umoja SACCO', country: 'KE', currency: 'KES', symbol: 'KSh', locale: 'en-KE', phonePrefix: '+254',
    mobileMoney: 'M-Pesa', rate: 12_900, fee: 1_000, domain: 'umoja.kooptrust.test',
    plan: 200_000,
    members: [['Wanjiru Kamau', '+254712000101', 4_500_000], ['Otieno Odhiambo', '+254722000102', 2_185_000], ['Achieng Atieno', '+254733000103', 960_000]],
    loan: { principal: 6_000_000, instalment: 550_000 },
    staff: [['Njeri Mwangi', 'admin', 'COOP_ADMIN'], ['Kiprono Bett', 'treasurer', 'TREASURER'], ['Amina Hassan', 'teller', 'TELLER'], ['Mutua Musyoka', 'auditor', 'AUDITOR']],
  },
  {
    code: 'UNI', name: 'Unity Savings Cooperative', shortName: 'Unity Savings', country: 'NG', currency: 'NGN', symbol: '₦', locale: 'en-NG', phonePrefix: '+234',
    mobileMoney: 'Bank transfer', rate: 155_000, fee: 5_000, domain: 'unity.kooptrust.test',
    plan: 1_000_000,
    members: [['Musa Ibrahim', '+2348030000101', 45_000_000], ['Aisha Bello', '+2348140000102', 21_850_000], ['Chinedu Okafor', '+2347060000103', 9_600_000]],
    loan: { principal: 15_000_000, instalment: 1_275_000 },
    staff: [['Ngozi Eze', 'admin', 'COOP_ADMIN'], ['Tunde Adeyemi', 'treasurer', 'TREASURER'], ['Amina Yusuf', 'teller', 'TELLER'], ['Emeka Obi', 'auditor', 'AUDITOR']],
  },
];

/**
 * @returns credentials generated on this run ({} if the database was already seeded)
 */
export async function seed(db, { writeCredentials = true, only = null } = {}) {
  if (await db.one('SELECT 1 FROM tenants LIMIT 1')) return { alreadySeeded: true };
  const out = { staff: [], invitations: [] };

  for (const T of TENANTS.filter((t) => !only || only.includes(t.code))) {
    const tenantId = sid(`tenant:${T.code}`);
    await db.run(`INSERT INTO tenants(id, code, name, short_name, country, currency, currency_symbol, locale, phone_prefix, mobile_money_label, ramp_rate_minor_per_asset, ramp_fee_minor)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [tenantId, T.code, T.name, T.shortName, T.country, T.currency, T.symbol, T.locale, T.phonePrefix, T.mobileMoney, T.rate, T.fee]);
    await db.run('INSERT INTO contribution_plans(id, tenant_id, name, amount_minor, due_day) VALUES ($1,$2,$3,$4,$5)', [sid(`plan:${T.code}`), tenantId, 'Monthly Savings', T.plan, 30]);

    let tellerLabel = 'Teller';
    for (const [fullName, local, role] of T.staff) {
      const email = `${local}@${T.domain}`;
      const password = randomPassword();
      await createStaff(db, tenantId, { fullName, email, password, role });
      out.staff.push({ cooperative: T.name, role, fullName, email, password });
      if (role === 'TELLER') tellerLabel = `${fullName} (Teller)`;
    }

    const post = (key, o) => postTransaction(db, { tenantId, recordedBy: tellerLabel, idempotencyKey: `seed:${key}`, ...o });
    for (let i = 0; i < T.members.length; i++) {
      const [fullName, phone, opening] = T.members[i];
      const memberId = sid(`member:${T.code}:${i + 1}`);
      await db.run("INSERT INTO members(id, tenant_id, member_no, full_name, phone, status, joined_at) VALUES ($1,$2,$3,$4,$5,'INVITED',$6)",
        [memberId, tenantId, `${T.code}-${String(i + 1).padStart(4, '0')}`, fullName, phone, `2026-0${i + 2}-10`]);
      out.invitations.push({ cooperative: T.name, member: fullName, phone, code: await createInvitation(db, tenantId, memberId) });
      await post(`open:${i}`, { type: 'DEPOSIT', memberId, amountMinor: opening, method: 'OPENING_BALANCE', reference: 'Opening balance migrated from paper ledger', postedAt: `2026-10-01T09:0${i}:00.000Z` });
    }

    const m1 = sid(`member:${T.code}:1`);
    const loanId = sid(`loan:${T.code}:1`);
    await db.run("INSERT INTO loans(id, tenant_id, member_id, product, principal_minor, instalment_minor, next_due, status) VALUES ($1,$2,$3,'Business Support Loan',$4,$5,'2026-11-30','REPAYING')",
      [loanId, tenantId, m1, T.loan.principal, T.loan.instalment]);
    await post('loan', { type: 'LOAN_DISBURSEMENT', memberId: m1, loanId, amountMinor: T.loan.principal, method: 'CASH', reference: 'Business Support Loan disbursed', postedAt: '2026-10-05T11:30:00.000Z' });
    await post('oct', { type: 'CONTRIBUTION', memberId: m1, amountMinor: T.plan, method: 'CASH', reference: 'Monthly savings - October', postedAt: '2026-10-28T10:42:00.000Z' });
    // a second, smaller loan so more than one member has something to repay
    const m3 = sid(`member:${T.code}:3`), loan3 = sid(`loan:${T.code}:3`);
    await db.run("INSERT INTO loans(id, tenant_id, member_id, product, principal_minor, instalment_minor, next_due, status) VALUES ($1,$2,$3,'Emergency Loan',$4,$5,'2026-11-30','REPAYING')",
      [loan3, tenantId, m3, T.loan.instalment * 4, T.loan.instalment]);
    await post('loan3', { type: 'LOAN_DISBURSEMENT', memberId: m3, loanId: loan3, amountMinor: T.loan.instalment * 4, method: 'CASH', reference: 'Emergency Loan disbursed', postedAt: '2026-10-12T09:45:00.000Z' });
    await post('rep1', { type: 'LOAN_REPAYMENT', memberId: m1, loanId, amountMinor: T.loan.instalment, method: 'CASH', reference: 'Loan instalment 1', postedAt: '2026-10-30T14:15:00.000Z' });
  }

  if (writeCredentials) {
    const lines = [
      'KoopTrust - initial sign-in details (generated once at first start).',
      'KEEP PRIVATE. This file is git-ignored. Change staff passwords and delete this file before any real use.',
      '', 'STAFF (admin web)', ...out.staff.map((s) => `  ${s.cooperative} | ${s.role.padEnd(10)} | ${s.email} | password: ${s.password}`),
      '', 'MEMBER INVITATIONS (mobile app: "I have an invitation")', ...out.invitations.map((i) => `  ${i.cooperative} | ${i.member} | phone: ${i.phone} | code: ${i.code}`), '',
    ];
    fs.mkdirSync(path.dirname(config.credentialsPath), { recursive: true });
    fs.writeFileSync(config.credentialsPath, lines.join('\n'));
  }
  return out;
}
