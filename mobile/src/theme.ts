// Kooptrust visual system (design batch 1): "A passbook, made digital."
export const c = {
  forest: '#0A3B2E', emerald: '#12A37C', emeraldText: '#0B7A5A', leaf: '#8DC63F', marigold: '#F3B13F',
  ground: '#F4F6F1', mint: '#E4F3EA', ink: '#10211B', muted: '#51625B', line: '#DDE5DF', lineSoft: '#EEF2EE', white: '#FFFFFF',
  warnFg: '#7A4F00', warnBg: '#FDF1D8', warnLine: '#C98A12', errFg: '#A8231A', errBg: '#FDECEA', errLine: '#E2A39D',
  infoFg: '#1D5FA8', infoBg: '#E7F0FB', okFg: '#0B6B4F', okBg: '#E4F3EA', neutralFg: '#3D4C46', neutralBg: '#F0F2EF',
  onDarkMuted: '#C9DDD3', simFg: '#47405A', simBg: '#E9E6EF',
};

// Static font files live in android/app/src/main/assets/fonts; each weight is its own family on Android.
export const f = {
  regular: 'Manrope_400Regular', medium: 'Manrope_500Medium', semi: 'Manrope_600SemiBold', bold: 'Manrope_700Bold', extra: 'Manrope_800ExtraBold',
  displaySemi: 'BricolageGrotesque_600SemiBold', display: 'BricolageGrotesque_700Bold', displayExtra: 'BricolageGrotesque_800ExtraBold',
};

/** Amounts are always written in full: "KSh 25,000.00", never "25k". */
export function money(minor: number, symbol: string): string {
  const abs = Math.abs(Math.round(minor));
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${minor < 0 ? '−' : ''}${symbol} ${whole}.${String(abs % 100).padStart(2, '0')}`;
}

/** "10,000.50" or "10000.5" -> minor units, or null when it is not a valid amount. */
export function parseAmount(text: string): number | null {
  const t = text.replace(/[,\s]/g, '');
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

export const trimAsset = (v: string | null | undefined) => (v ?? '').replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');
export const shortKey = (k: string | null | undefined, n = 6) => (k ? `${k.slice(0, n)}…${k.slice(-n)}` : '—');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = (n: number) => String(n).padStart(2, '0');
export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
export function dayMonth(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
