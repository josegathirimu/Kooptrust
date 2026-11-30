// Stellar amounts have 7 decimal places. We keep them as integer "stroops" to avoid float errors.
export const STROOPS = 10_000_000;

export function toStroops(amountString) {
  const [whole, frac = ''] = String(amountString).trim().split('.');
  if (!/^\d+$/.test(whole) || !/^\d{0,7}$/.test(frac)) throw new Error(`Invalid Stellar amount: ${amountString}`);
  return Number(whole) * STROOPS + Number(frac.padEnd(7, '0'));
}

export function fromStroops(stroops) {
  const s = String(Math.trunc(stroops)).padStart(8, '0');
  return `${s.slice(0, -7)}.${s.slice(-7)}`;
}
