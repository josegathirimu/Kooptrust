// Password / PIN hashing, session tokens and the role-permission matrix.
import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

export async function hashSecret(secret) {
  const salt = randomBytes(16);
  const key = await scryptAsync(String(secret), salt, 32);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

export async function verifySecret(secret, stored) {
  if (!stored) return false;
  const [scheme, saltHex, keyHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !keyHex) return false;
  const key = await scryptAsync(String(secret), Buffer.from(saltHex, 'hex'), 32);
  const want = Buffer.from(keyHex, 'hex');
  return key.length === want.length && timingSafeEqual(key, want);
}

export const sha256 = (v) => createHash('sha256').update(String(v)).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const randomCode = (n) => [...randomBytes(n)].map((b) => ALPHABET[b % ALPHABET.length]).join('');
export const randomPassword = () => `${randomCode(4)}-${randomCode(4)}-${randomCode(4)}`.toLowerCase();

// Granular permissions grouped by role. '*' = every staff permission.
export const ROLES = {
  COOP_ADMIN: { label: 'Cooperative Admin', perms: ['*'] },
  TREASURER: { label: 'Treasurer', perms: ['dashboard.read', 'member.read', 'transaction.read', 'transaction.reverse', 'payment.read', 'payment.resolve', 'audit.read', 'audit.anchor', 'auditlog.read'] },
  TELLER: { label: 'Teller', perms: ['dashboard.read', 'member.read', 'member.create', 'teller.post', 'transaction.read'] },
  AUDITOR: { label: 'Auditor', perms: ['dashboard.read', 'member.read', 'transaction.read', 'payment.read', 'audit.read', 'auditlog.read'] },
  MEMBER: { label: 'Member', perms: ['member.self'] },
};
export const STAFF_ROLES = ['COOP_ADMIN', 'TREASURER', 'TELLER', 'AUDITOR'];

export function can(role, perm) {
  const perms = ROLES[role]?.perms || [];
  if (perm === 'member.self') return role === 'MEMBER';
  return role !== 'MEMBER' && (perms.includes('*') || perms.includes(perm));
}

export const permissionsOf = (role) => {
  const all = [...new Set(Object.values(ROLES).flatMap((r) => r.perms))].filter((p) => p !== '*' && p !== 'member.self');
  return role === 'MEMBER' ? ['member.self'] : all.filter((p) => can(role, p));
};

export function validPin(pin) {
  const p = String(pin || '');
  if (!/^\d{6}$/.test(p)) return 'Your PIN must be exactly 6 digits.';
  if (/^(\d)\1{5}$/.test(p) || '0123456789'.includes(p) || '9876543210'.includes(p)) return 'That PIN is too easy to guess. Choose a different one.';
  return null;
}

/** Normalise a phone number to E.164 using the cooperative's country prefix (e.g. +254). */
export function normalisePhone(input, prefix) {
  const raw = String(input || '').replace(/[\s()-]/g, '');
  if (/^\+\d{9,15}$/.test(raw)) return raw;
  if (!prefix) return null;
  const digits = prefix.replace('+', '');
  if (raw.startsWith(digits) && /^\d{10,15}$/.test(raw)) return `+${raw}`;
  if (/^0\d{8,11}$/.test(raw)) return `${prefix}${raw.slice(1)}`;
  if (/^\d{8,11}$/.test(raw)) return `${prefix}${raw}`;
  return null;
}

export const maskPhone = (p) => (p ? `${p.slice(0, 5)}••••${p.slice(-2)}` : '');
