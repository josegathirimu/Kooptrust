// Shared components from the Kooptrust design system, sized for a 360 dp phone:
// big touch targets (min 48 dp), 16 px body text, icons always paired with labels.
import React, { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, RefreshControl, type TextStyle, type ViewStyle, type StyleProp } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { c, f } from '../theme';
import type { AnchorStatus, PaymentStatus } from '../lib/api';

// ---- text -------------------------------------------------------------------------------------------
export const T = ({ style, ...p }: React.ComponentProps<typeof Text>) => <Text {...p} style={[s.body, style]} />;
export const H1 = ({ style, ...p }: React.ComponentProps<typeof Text>) => <Text accessibilityRole="header" {...p} style={[s.h1, style]} />;
export const H2 = ({ style, ...p }: React.ComponentProps<typeof Text>) => <Text accessibilityRole="header" {...p} style={[s.h2, style]} />;
export const Muted = ({ style, ...p }: React.ComponentProps<typeof Text>) => <Text {...p} style={[s.body, s.muted, style]} />;
export const Label = ({ style, ...p }: React.ComponentProps<typeof Text>) => <Text {...p} style={[s.label, style]} />;
export const Mono = ({ style, ...p }: React.ComponentProps<typeof Text>) => <Text selectable {...p} style={[s.mono, style]} />;

// ---- icons (stroke icons, same set as the web) ----------------------------------------------------------
type IconName = 'shield' | 'clock' | 'alert' | 'home' | 'pay' | 'wallet' | 'more' | 'check' | 'back';
export function Icon({ name, size = 22, color = c.ink }: { name: IconName; size?: number; color?: string }) {
  const p = { stroke: color, strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === 'shield' && <><Path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z" {...p} /><Path d="m9 12 2 2 4-4" {...p} /></>}
      {name === 'clock' && <><Circle cx="12" cy="12" r="9" {...p} /><Path d="M12 7v5l3 2" {...p} /></>}
      {name === 'alert' && <><Circle cx="12" cy="12" r="9" {...p} /><Path d="M12 8v5M12 16.5v.01" {...p} /></>}
      {name === 'home' && <><Path d="M3 11 12 4l9 7v9H3v-9Z" {...p} /><Path d="M10 20v-6h4v6" {...p} /></>}
      {name === 'pay' && <><Rect x="3" y="6" width="18" height="13" rx="3" {...p} /><Path d="M3 10h18M7 15h4" {...p} /></>}
      {name === 'wallet' && <><Path d="M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7Zm0 0V6a2 2 0 0 1 2-2h10" {...p} /><Path d="M16 13.5h.01" {...p} /></>}
      {name === 'more' && <Path d="M5 7h14M5 12h14M5 17h14" {...p} />}
      {name === 'check' && <Path d="m5 12 5 5 9-10" {...p} />}
      {name === 'back' && <Path d="m14 6-6 6 6 6" {...p} />}
    </Svg>
  );
}

// ---- layout -----------------------------------------------------------------------------------------
export function Screen({ children, scroll = true, onRefresh, refreshing = false, footer, padded = true }:
  { children: React.ReactNode; scroll?: boolean; onRefresh?: () => void; refreshing?: boolean; footer?: React.ReactNode; padded?: boolean }) {
  const content = padded ? s.screenPad : undefined;
  return (
    <SafeAreaView style={s.screen} edges={['left', 'right', 'bottom']}>
      {scroll
        ? <ScrollView contentContainerStyle={content} keyboardShouldPersistTaps="handled" refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={c.emerald} colors={[c.emerald]} /> : undefined}>{children}</ScrollView>
        : <View style={[{ flex: 1 }, content]}>{children}</View>}
      {footer ? <View style={s.footer}>{footer}</View> : null}
    </SafeAreaView>
  );
}
export const Card = ({ style, ...p }: React.ComponentProps<typeof View>) => <View {...p} style={[s.card, style]} />;
export const Row = ({ style, ...p }: React.ComponentProps<typeof View>) => <View {...p} style={[s.row, style]} />;
export const Gap = ({ h = 14 }: { h?: number }) => <View style={{ height: h }} />;

// ---- buttons ------------------------------------------------------------------------------------------
type BtnKind = 'cta' | 'primary' | 'outline' | 'danger';
export function Button({ title, onPress, kind = 'primary', loading = false, disabled = false, style, small = false }:
  { title: string; onPress: () => void; kind?: BtnKind; loading?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>; small?: boolean }) {
  const bg = { cta: c.marigold, primary: c.forest, outline: c.white, danger: c.white }[kind];
  const fg = { cta: c.forest, primary: c.white, outline: c.forest, danger: c.errFg }[kind];
  const border = kind === 'outline' ? c.forest : kind === 'danger' ? c.errFg : 'transparent';
  const off = disabled || loading;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: off, busy: loading }} disabled={off} onPress={onPress}
      style={({ pressed }) => [s.btn, small && s.btnSmall, { backgroundColor: bg, borderColor: border, borderWidth: border === 'transparent' ? 0 : 1.5, opacity: off ? 0.55 : pressed ? 0.85 : 1 }, style]}>
      {loading ? <ActivityIndicator color={fg} /> : <Text style={[s.btnText, small && { fontSize: 15 }, { color: fg, fontFamily: kind === 'cta' ? f.extra : f.bold }]}>{title}</Text>}
    </Pressable>
  );
}
export const LinkText = ({ title, onPress, style }: { title: string; onPress: () => void; style?: StyleProp<TextStyle> }) => (
  <Pressable accessibilityRole="link" onPress={onPress} hitSlop={10}><Text style={[s.link, style]}>{title}</Text></Pressable>
);

// ---- inputs -------------------------------------------------------------------------------------------
export function Field({ label, hint, error, ...p }: React.ComponentProps<typeof TextInput> & { label: string; hint?: string; error?: string | null }) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Label>{label}</Label>
      <TextInput placeholderTextColor="#8A9892" {...p} onFocus={(e) => { setFocus(true); p.onFocus?.(e); }} onBlur={(e) => { setFocus(false); p.onBlur?.(e); }}
        accessibilityLabel={label} style={[s.input, focus && { borderColor: c.emerald }, !!error && { borderColor: c.errFg }, p.style]} />
      {error ? <Text style={s.err}>{error}</Text> : hint ? <Muted style={{ fontSize: 14 }}>{hint}</Muted> : null}
    </View>
  );
}

export function AmountInput({ symbol, value, onChangeText, hint, error }: { symbol: string; value: string; onChangeText: (t: string) => void; hint?: string; error?: string | null }) {
  return (
    <View style={{ gap: 6 }}>
      <Label>Amount</Label>
      <View style={[s.amountBox, !!error && { borderColor: c.errFg }]}>
        <Text style={s.amountSymbol}>{symbol}</Text>
        <TextInput accessibilityLabel="Amount" value={value} onChangeText={onChangeText} keyboardType="decimal-pad" style={s.amountInput} placeholder="0.00" placeholderTextColor="#8A9892" />
      </View>
      {error ? <Text style={s.err}>{error}</Text> : hint ? <Muted style={{ fontSize: 14 }}>{hint}</Muted> : null}
    </View>
  );
}

/** Six separate boxes over one hidden numeric field. */
export function PinInput({ value, onChange, autoFocus = true, error }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; error?: string | null }) {
  const ref = useRef<React.ComponentRef<typeof TextInput>>(null);
  return (
    <View style={{ gap: 8 }}>
      <Pressable onPress={() => ref.current?.focus()} accessibilityLabel="6-digit PIN" style={s.pinRow}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <View key={i} style={[s.pinBox, value.length === i && { borderColor: c.emerald }, !!error && { borderColor: c.errFg }]}>
            {value.length > i ? <View style={s.pinDot} /> : null}
          </View>
        ))}
      </Pressable>
      <TextInput ref={ref} value={value} onChangeText={(t) => onChange(t.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" maxLength={6}
        autoFocus={autoFocus} secureTextEntry caretHidden importantForAutofill="no" autoComplete="off" style={s.pinHidden} />
      {error ? <Text style={[s.err, { textAlign: 'center' }]}>{error}</Text> : null}
    </View>
  );
}

// ---- status -------------------------------------------------------------------------------------------
type Tone = 'ok' | 'warn' | 'err' | 'info' | 'neutral' | 'test' | 'sim';
const TONE: Record<Tone, [string, string]> = {
  ok: [c.okBg, c.okFg], warn: [c.warnBg, c.warnFg], err: [c.errBg, c.errFg], info: [c.infoBg, c.infoFg],
  neutral: [c.neutralBg, c.neutralFg], test: [c.ink, c.marigold], sim: [c.simBg, c.simFg],
};
export function Chip({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  const [bg, fg] = TONE[tone];
  return <View style={[s.chip, { backgroundColor: bg }]}><Text style={[s.chipText, { color: fg }]}>{label}</Text></View>;
}
export const TestnetChip = () => <Chip label="TESTNET" tone="test" />;
export const SimChip = () => <Chip label="SIMULATED" tone="sim" />;

export const PAYMENT_LABEL: Record<PaymentStatus, [Tone, string]> = {
  AWAITING_PAYMENT: ['warn', 'Awaiting payment'], PENDING_CONFIRMATION: ['info', 'Confirming'], CONFIRMED: ['ok', 'Paid'],
  UNDERPAID: ['err', 'Underpaid'], OVERPAID: ['err', 'Overpaid'], LATE: ['err', 'Late payment'], WRONG_ASSET: ['err', 'Wrong asset'],
  EXPIRED: ['neutral', 'Quote expired'], FAILED: ['err', 'Failed'], LEDGER_EXCEPTION: ['err', 'Under review'], REFUND_DUE: ['warn', 'Refund due'],
};

export function Alert({ tone = 'info', children, icon = true }: { tone?: 'ok' | 'warn' | 'err' | 'info'; children: React.ReactNode; icon?: boolean }) {
  const [bg, fg] = TONE[tone];
  return (
    <View style={[s.alert, { backgroundColor: bg }]} accessibilityRole="alert">
      {icon ? <Icon name={tone === 'ok' ? 'check' : tone === 'info' ? 'clock' : 'alert'} size={20} color={fg} /> : null}
      <Text style={[s.alertText, { color: fg }]}>{children}</Text>
    </View>
  );
}

/** Verified-record seal: three states, always colour + words + icon. */
export function Seal({ status, anchoredAt, onPress, mini = false }: { status: AnchorStatus | 'MISMATCH'; anchoredAt?: string | null; onPress?: () => void; mini?: boolean }) {
  const m = {
    ANCHORED: { bg: c.mint, fg: c.okFg, border: c.emerald, dashed: false, icon: 'shield' as const, title: 'Verified record · Anchored', sub: anchoredAt ? `Sealed ${anchoredAt}` : 'Sealed on a public ledger', short: 'Anchored' },
    PENDING: { bg: '#FDF8EC', fg: c.warnFg, border: c.warnLine, dashed: true, icon: 'clock' as const, title: 'On-chain pending', sub: 'Usually sealed within a minute', short: 'Pending' },
    FAILED: { bg: c.errBg, fg: c.errFg, border: c.errLine, dashed: false, icon: 'alert' as const, title: 'Anchor failed · retrying', sub: 'Your money is safe; only the seal is delayed', short: 'Delayed' },
    MISMATCH: { bg: c.errBg, fg: c.errFg, border: c.errLine, dashed: false, icon: 'alert' as const, title: 'Does not match its seal', sub: 'Changed after it was sealed', short: 'Mismatch' },
  }[status] ?? { bg: '#FDF8EC', fg: c.warnFg, border: c.warnLine, dashed: true, icon: 'clock' as const, title: 'On-chain pending', sub: '', short: 'Pending' };
  if (mini) return <View style={[s.sealMini, { backgroundColor: m.bg, borderColor: m.border }]}><Icon name={m.icon} size={13} color={m.fg} /><Text style={[s.sealMiniText, { color: m.fg }]}>{m.short}</Text></View>;
  return (
    <Pressable accessibilityRole="button" accessibilityHint="Explains what this seal means" onPress={onPress}
      style={[s.seal, { backgroundColor: m.bg, borderColor: m.border, borderStyle: m.dashed ? 'dashed' : 'solid' }]}>
      <Icon name={m.icon} size={24} color={m.fg} />
      <View style={{ flex: 1 }}><Text style={[s.sealTitle, { color: m.fg }]}>{m.title}</Text><Text style={[s.sealSub, { color: m.fg }]}>{m.sub}</Text></View>
    </Pressable>
  );
}

/** Vertical progress tracker (five steps do not fit across a 360 dp screen with long labels). */
export function Tracker({ steps, done, blocked = false }: { steps: string[]; done: number; blocked?: boolean }) {
  return (
    <View style={{ gap: 10 }}>
      {steps.map((label, i) => {
        const state = i < done ? 'done' : i === done ? (blocked ? 'blocked' : 'now') : 'todo';
        const color = { done: c.emerald, now: c.marigold, blocked: c.errFg, todo: '#E5EAE6' }[state];
        return (
          <View key={label} style={s.row} accessibilityLabel={`${label}: ${state === 'done' ? 'done' : state === 'now' ? 'in progress' : state === 'blocked' ? 'stopped' : 'not started'}`}>
            <View style={[s.trackDot, { backgroundColor: color }]}>{state === 'done' ? <Icon name="check" size={13} color={c.white} /> : null}</View>
            <Text style={[s.body, { fontFamily: state === 'todo' ? f.medium : f.bold, color: state === 'todo' ? c.muted : state === 'blocked' ? c.errFg : state === 'now' ? c.warnFg : c.ink }]}>{label}</Text>
          </View>
        );
      })}
    </View>
  );
}

export function KeyValue({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={s.kv}>
      <Muted style={{ fontSize: 15, flexShrink: 0 }}>{label}</Muted>
      <Text selectable style={[mono ? s.mono : s.kvValue, { flex: 1, textAlign: 'right' }]}>{value}</Text>
    </View>
  );
}

export const Loading = ({ label = 'Loading…' }: { label?: string }) => (
  <View style={s.center}><ActivityIndicator size="large" color={c.emerald} /><Muted style={{ marginTop: 12 }}>{label}</Muted></View>
);
export const ErrorState = ({ message, onRetry }: { message: string; onRetry: () => void }) => (
  <View style={s.center}><Icon name="alert" size={40} color={c.errFg} /><T style={{ textAlign: 'center', marginVertical: 12 }}>{message}</T><Button title="Try again" kind="outline" onPress={onRetry} /></View>
);

export const s = StyleSheet.create({
  body: { fontFamily: f.medium, fontSize: 16, lineHeight: 23, color: c.ink },
  muted: { color: c.muted },
  h1: { fontFamily: f.display, fontSize: 28, lineHeight: 32, color: c.forest, letterSpacing: -0.4 },
  h2: { fontFamily: f.display, fontSize: 20, lineHeight: 25, color: c.forest },
  label: { fontFamily: f.bold, fontSize: 14, color: c.muted },
  mono: { fontFamily: 'monospace', fontSize: 13, lineHeight: 19, color: c.ink },
  link: { fontFamily: f.bold, fontSize: 16, color: c.emeraldText, textDecorationLine: 'underline' },
  err: { fontFamily: f.semi, fontSize: 14, color: c.errFg },
  screen: { flex: 1, backgroundColor: c.ground },
  screenPad: { padding: 16, gap: 14, paddingBottom: 28 },
  footer: { padding: 16, paddingTop: 10, backgroundColor: c.ground, borderTopWidth: 1, borderTopColor: c.line, gap: 10 },
  card: { backgroundColor: c.white, borderWidth: 1, borderColor: c.line, borderRadius: 18, padding: 16, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  btn: { minHeight: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  btnSmall: { minHeight: 48, borderRadius: 14 },
  btnText: { fontSize: 17 },
  input: { minHeight: 52, borderWidth: 1.5, borderColor: '#C9D4CC', borderRadius: 14, paddingHorizontal: 14, backgroundColor: '#FBFDFB', fontFamily: f.semi, fontSize: 17, color: c.ink },
  amountBox: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 2, borderColor: c.emerald, borderRadius: 16, paddingHorizontal: 16, backgroundColor: '#FBFDFB' },
  amountSymbol: { fontFamily: f.displaySemi, fontSize: 24, color: c.muted },
  amountInput: { flex: 1, fontFamily: f.display, fontSize: 30, color: c.forest, paddingVertical: 10 },
  pinRow: { flexDirection: 'row', justifyContent: 'center', gap: 10 },
  pinBox: { width: 46, height: 56, borderRadius: 14, borderWidth: 2, borderColor: '#C9D4CC', backgroundColor: c.white, alignItems: 'center', justifyContent: 'center' },
  pinDot: { width: 14, height: 14, borderRadius: 7, backgroundColor: c.forest },
  pinHidden: { position: 'absolute', opacity: 0.01, height: 56, width: '100%' },
  chip: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  chipText: { fontFamily: f.bold, fontSize: 13 },
  alert: { flexDirection: 'row', gap: 10, padding: 12, borderRadius: 14, alignItems: 'flex-start' },
  alertText: { flex: 1, fontFamily: f.semi, fontSize: 15, lineHeight: 21 },
  seal: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, borderWidth: 1.5, minHeight: 56 },
  sealTitle: { fontFamily: f.bold, fontSize: 15 },
  sealSub: { fontFamily: f.semi, fontSize: 13 },
  sealMini: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-end', borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  sealMiniText: { fontFamily: f.bold, fontSize: 12 },
  trackDot: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  kv: { flexDirection: 'row', justifyContent: 'space-between', gap: 14, paddingVertical: 4 },
  kvValue: { fontFamily: f.bold, fontSize: 15, color: c.ink },
});
