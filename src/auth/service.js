// Sign-in, sessions, invitations and member registration.
// Identity (users) is separate from membership, so one person can belong to several cooperatives.
import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { logActivity } from '../db.js';
import { hashSecret, verifySecret, sha256, newToken, randomCode, normalisePhone, validPin, STAFF_ROLES, ROLES, permissionsOf } from './security.js';

export class AuthError extends Error {
  constructor(code, message, status = 401) { super(message); this.code = code; this.status = status; }
}

const GENERIC = 'Those details do not match. Check them and try again.';

async function checkLock(user) {
  if (user?.locked_until && new Date(user.locked_until) > new Date()) {
    const mins = Math.ceil((new Date(user.locked_until) - Date.now()) / 60000);
    throw new AuthError('LOCKED', `Too many attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`, 429);
  }
}

async function recordFailure(db, user) {
  if (!user) return;
  const attempts = user.failed_attempts + 1;
  const lock = attempts >= config.auth.maxFailedAttempts ? new Date(Date.now() + config.auth.lockMinutes * 60000).toISOString() : null;
  await db.run('UPDATE users SET failed_attempts = $1, locked_until = $2 WHERE id = $3', [lock ? 0 : attempts, lock, user.id]);
  if (lock) await logActivity(db, { userId: user.id, actor: user.full_name, action: 'ACCOUNT_LOCKED', entity: 'user', entityId: user.id });
}

const clearFailures = (db, userId) => db.run('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = $1', [userId]);

async function createSession(db, userId, membershipId, { device = null, hours }) {
  const token = newToken();
  const expires = new Date(Date.now() + hours * 3600_000).toISOString();
  await db.run('INSERT INTO sessions(token_hash, user_id, membership_id, device, expires_at) VALUES ($1,$2,$3,$4,$5)', [sha256(token), userId, membershipId, device ? String(device).slice(0, 120) : null, expires]);
  return { token, expiresAt: expires };
}

/** Resolve a bearer token to the acting user, their role and their cooperative. */
export async function authenticate(db, token) {
  if (!token) return null;
  const s = await db.one(`SELECT s.token_hash, u.id AS user_id, u.full_name, u.phone, u.email,
      m.id AS membership_id, m.role, m.member_id, m.tenant_id, t.status AS tenant_status
    FROM sessions s JOIN users u ON u.id = s.user_id JOIN memberships m ON m.id = s.membership_id JOIN tenants t ON t.id = m.tenant_id
    WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND m.status = 'ACTIVE'`, [sha256(token)]);
  if (!s || s.tenant_status !== 'ACTIVE') return null;
  return {
    tokenHash: s.token_hash, userId: s.user_id, fullName: s.full_name, phone: s.phone, email: s.email,
    membershipId: s.membership_id, role: s.role, roleLabel: ROLES[s.role]?.label ?? s.role, memberId: s.member_id, tenantId: s.tenant_id,
    actor: `${s.full_name} (${ROLES[s.role]?.label ?? s.role})`,
  };
}

export const tenantView = (t) => ({
  id: t.id, code: t.code, name: t.name, shortName: t.short_name, country: t.country, currency: t.currency, symbol: t.currency_symbol,
  locale: t.locale, phonePrefix: t.phone_prefix, mobileMoneyLabel: t.mobile_money_label, cryptoEnabled: t.crypto_enabled,
});

export async function sessionView(db, ctx) {
  const tenant = await db.one('SELECT * FROM tenants WHERE id = $1', [ctx.tenantId]);
  const memberships = await db.all(`SELECT m.id, m.role, t.name, t.short_name, t.code FROM memberships m JOIN tenants t ON t.id = m.tenant_id
    WHERE m.user_id = $1 AND m.status = 'ACTIVE' AND t.status = 'ACTIVE' ORDER BY t.name`, [ctx.userId]);
  return {
    user: { id: ctx.userId, fullName: ctx.fullName, phone: ctx.phone, email: ctx.email },
    role: ctx.role, roleLabel: ctx.roleLabel, permissions: permissionsOf(ctx.role), memberId: ctx.memberId, membershipId: ctx.membershipId,
    tenant: tenantView(tenant),
    memberships: memberships.map((m) => ({ id: m.id, role: m.role, roleLabel: ROLES[m.role]?.label ?? m.role, cooperative: m.name, code: m.code })),
  };
}

export async function staffLogin(db, { email, password, device }) {
  const user = await db.one('SELECT * FROM users WHERE lower(email) = lower($1)', [String(email || '').trim()]);
  await checkLock(user);
  const ok = await verifySecret(String(password || ''), user?.password_hash);
  if (!ok) { await recordFailure(db, user); throw new AuthError('BAD_CREDENTIALS', GENERIC); }
  const membership = await db.one(`SELECT m.* FROM memberships m JOIN tenants t ON t.id = m.tenant_id
    WHERE m.user_id = $1 AND m.status = 'ACTIVE' AND t.status = 'ACTIVE' AND m.role = ANY($2) ORDER BY t.name LIMIT 1`, [user.id, STAFF_ROLES]);
  if (!membership) throw new AuthError('NO_ACCESS', 'Your account has no active staff role. Contact your cooperative admin.', 403);
  await clearFailures(db, user.id);
  await logActivity(db, { tenantId: membership.tenant_id, userId: user.id, actor: user.full_name, action: 'STAFF_LOGIN', entity: 'user', entityId: user.id });
  return createSession(db, user.id, membership.id, { device, hours: config.auth.staffSessionHours });
}

export async function memberLogin(db, { phone, pin, device }) {
  const e164 = normalisePhone(phone, null);
  const user = e164 ? await db.one('SELECT * FROM users WHERE phone = $1', [e164]) : null;
  await checkLock(user);
  const ok = await verifySecret(String(pin || ''), user?.pin_hash);
  if (!ok) { await recordFailure(db, user); throw new AuthError('BAD_CREDENTIALS', GENERIC); }
  const membership = await db.one(`SELECT m.* FROM memberships m JOIN tenants t ON t.id = m.tenant_id JOIN members mb ON mb.id = m.member_id
    WHERE m.user_id = $1 AND m.role = 'MEMBER' AND m.status = 'ACTIVE' AND t.status = 'ACTIVE' AND mb.status = 'ACTIVE' ORDER BY t.name LIMIT 1`, [user.id]);
  if (!membership) throw new AuthError('NO_ACCESS', 'Your membership is not active. Contact your cooperative office.', 403);
  await clearFailures(db, user.id);
  return createSession(db, user.id, membership.id, { device, hours: config.auth.memberSessionDays * 24 });
}

/** Re-check the PIN for a sensitive action (for example before signing a payment on the phone). */
export async function verifyPin(db, ctx, pin) {
  const user = await db.one('SELECT * FROM users WHERE id = $1', [ctx.userId]);
  await checkLock(user);
  if (!(await verifySecret(String(pin || ''), user.pin_hash))) { await recordFailure(db, user); throw new AuthError('BAD_PIN', 'That PIN is not correct.'); }
  await clearFailures(db, user.id);
  return { ok: true };
}

export async function switchMembership(db, ctx, membershipId) {
  const m = await db.one("SELECT id FROM memberships WHERE id = $1 AND user_id = $2 AND status = 'ACTIVE'", [membershipId, ctx.userId]);
  if (!m) throw new AuthError('NO_ACCESS', 'You do not belong to that cooperative.', 403);
  await db.run('UPDATE sessions SET membership_id = $1 WHERE token_hash = $2', [m.id, ctx.tokenHash]);
}

export const logout = (db, ctx) => db.run('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1', [ctx.tokenHash]);

// ---- members and invitations -------------------------------------------------------------------------

export async function createInvitation(db, tenantId, memberId, createdBy = null) {
  const code = randomCode(8);
  await db.run('UPDATE invitations SET expires_at = now() WHERE member_id = $1 AND used_at IS NULL', [memberId]);
  await db.run('INSERT INTO invitations(id, tenant_id, member_id, code_hash, expires_at, created_by) VALUES ($1,$2,$3,$4,$5,$6)',
    [randomUUID(), tenantId, memberId, sha256(code), new Date(Date.now() + config.auth.inviteDays * 86400_000).toISOString(), createdBy]);
  return code; // shown once to staff / sent to the member; only its hash is stored
}

/** Staff-assisted registration: creates the member record and an invitation for the mobile app. */
export async function createMember(db, ctx, { fullName, phone }) {
  const tenant = await db.one('SELECT * FROM tenants WHERE id = $1', [ctx.tenantId]);
  const name = String(fullName || '').trim().replace(/\s+/g, ' ');
  if (name.length < 3) throw new AuthError('BAD_NAME', "Enter the member's full name.", 400);
  const e164 = normalisePhone(phone, tenant.phone_prefix);
  if (!e164) throw new AuthError('BAD_PHONE', `Enter a valid phone number, for example ${tenant.phone_prefix}7XXXXXXXX.`, 400);
  if (await db.one('SELECT 1 FROM members WHERE tenant_id = $1 AND phone = $2', [ctx.tenantId, e164])) throw new AuthError('PHONE_IN_USE', 'A member with that phone number already exists.', 409);

  return db.tx(async (t) => {
    const n = (await t.one('SELECT COUNT(*)::int n FROM members WHERE tenant_id = $1', [ctx.tenantId])).n + 1;
    const id = randomUUID();
    const memberNo = `${tenant.code}-${String(n).padStart(4, '0')}`;
    await t.run("INSERT INTO members(id, tenant_id, member_no, full_name, phone, status, joined_at) VALUES ($1,$2,$3,$4,$5,'INVITED',$6)",
      [id, ctx.tenantId, memberNo, name, e164, new Date().toISOString().slice(0, 10)]);
    const code = await createInvitation(t, ctx.tenantId, id, ctx.userId);
    await logActivity(t, { tenantId: ctx.tenantId, userId: ctx.userId, actor: ctx.actor, action: 'MEMBER_CREATED', entity: 'member', entityId: id, detail: { memberNo } });
    return { id, memberNo, inviteCode: code, phone: e164 };
  });
}

/** Member accepts an invitation in the mobile app: confirms their phone, sets a PIN, becomes ACTIVE. */
export async function acceptInvitation(db, { phone, code, pin, device }) {
  const inv = await db.one(`SELECT i.*, m.phone AS member_phone, m.full_name, m.member_no, t.phone_prefix FROM invitations i
    JOIN members m ON m.id = i.member_id JOIN tenants t ON t.id = i.tenant_id WHERE i.code_hash = $1`, [sha256(String(code || '').trim().toUpperCase())]);
  const e164 = inv ? normalisePhone(phone, inv.phone_prefix) : null;
  if (!inv || e164 !== inv.member_phone) throw new AuthError('BAD_INVITE', 'That phone number and invitation code do not match. Check them and try again.', 400);
  if (inv.used_at) throw new AuthError('INVITE_USED', 'This invitation has already been used. Log in with your PIN instead.', 400);
  if (new Date(inv.expires_at) < new Date()) throw new AuthError('INVITE_EXPIRED', 'This invitation has expired. Ask your cooperative office for a new one.', 400);
  const pinProblem = validPin(pin);
  if (pinProblem) throw new AuthError('WEAK_PIN', pinProblem, 400);

  return db.tx(async (t) => {
    const claimed = await t.run('UPDATE invitations SET used_at = now() WHERE id = $1 AND used_at IS NULL', [inv.id]);
    if (!claimed) throw new AuthError('INVITE_USED', 'This invitation has already been used.', 400);
    const pinHash = await hashSecret(pin);
    let user = await t.one('SELECT * FROM users WHERE phone = $1', [e164]);
    if (user) await t.run('UPDATE users SET pin_hash = $1, failed_attempts = 0, locked_until = NULL WHERE id = $2', [pinHash, user.id]);
    else {
      user = { id: randomUUID() };
      await t.run('INSERT INTO users(id, full_name, phone, pin_hash) VALUES ($1,$2,$3,$4)', [user.id, inv.full_name, e164, pinHash]);
    }
    const membershipId = randomUUID();
    await t.run(`INSERT INTO memberships(id, user_id, tenant_id, role, member_id) VALUES ($1,$2,$3,'MEMBER',$4)
                 ON CONFLICT (user_id, tenant_id, role) DO UPDATE SET member_id = EXCLUDED.member_id, status = 'ACTIVE'`, [membershipId, user.id, inv.tenant_id, inv.member_id]);
    const m = await t.one("SELECT id FROM memberships WHERE user_id = $1 AND tenant_id = $2 AND role = 'MEMBER'", [user.id, inv.tenant_id]);
    await t.run("UPDATE members SET status = 'ACTIVE' WHERE id = $1", [inv.member_id]);
    await logActivity(t, { tenantId: inv.tenant_id, userId: user.id, actor: `member:${inv.member_no}`, action: 'INVITATION_ACCEPTED', entity: 'member', entityId: inv.member_id });
    return createSession(t, user.id, m.id, { device, hours: config.auth.memberSessionDays * 24 });
  });
}

/** Used by the seed and by "add staff": creates (or reuses) a user and gives them a staff role. */
export async function createStaff(db, tenantId, { fullName, email, password, role }) {
  if (!STAFF_ROLES.includes(role)) throw new AuthError('BAD_ROLE', 'Unknown staff role.', 400);
  let user = await db.one('SELECT id FROM users WHERE lower(email) = lower($1)', [email]);
  if (!user) {
    user = { id: randomUUID() };
    await db.run('INSERT INTO users(id, full_name, email, password_hash) VALUES ($1,$2,$3,$4)', [user.id, fullName, email.toLowerCase(), await hashSecret(password)]);
  }
  await db.run('INSERT INTO memberships(id, user_id, tenant_id, role) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, tenant_id, role) DO NOTHING', [randomUUID(), user.id, tenantId, role]);
  return user.id;
}
