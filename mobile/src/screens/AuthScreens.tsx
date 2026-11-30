// G-01 Splash, M-01 Welcome, G-05 Accept invitation, M-02 Set PIN, G-02 Log in, and the PIN lock.
import React, { useEffect, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { api, ApiError } from '../lib/api';
import { useSession } from '../session';
import { Alert, Button, Card, Field, Gap, H1, Label, LinkText, Loading, Muted, PinInput, Screen, T, TestnetChip, s } from '../components/ui';
import { c, f } from '../theme';

export type AuthStack = { Welcome: undefined; Login: undefined; Invite: undefined; SetPin: { phone: string; code: string } };
type P<K extends keyof AuthStack> = NativeStackScreenProps<AuthStack, K>;

const logo = require('../assets/kooptrust-logo.png');
const Logo = ({ height = 64 }: { height?: number }) => <Image source={logo} accessibilityLabel="Kooptrust" resizeMode="contain" style={{ height, width: height * 2.6, alignSelf: 'flex-start' }} />;

export const Splash = () => <View style={[s.center, { backgroundColor: c.ground }]}><Logo height={72} /><Loading label="" /></View>;

export function Welcome({ navigation }: P<'Welcome'>) {
  return (
    <Screen footer={<><Button kind="cta" title="I have an invitation" onPress={() => navigation.navigate('Invite')} /><Button kind="outline" title="Log in" onPress={() => navigation.navigate('Login')} /></>}>
      <Gap h={24} /><Logo height={72} /><Gap h={8} />
      <H1 style={{ fontSize: 34, lineHeight: 38 }}>See your savings and loans anytime.</H1>
      <Muted>Your cooperative passbook, on your phone. Every transaction is sealed so it cannot be changed without detection.</Muted>
      <TestnetChip />
    </Screen>
  );
}

type Country = { country: string; phonePrefix: string };
const COUNTRY_NAMES: Record<string, string> = { KE: 'Kenya', NG: 'Nigeria', UG: 'Uganda', TZ: 'Tanzania', GH: 'Ghana' };

/** Phone number with a country prefix picker. Returns the number in international format. */
function PhoneField({ prefix, setPrefix, value, onChange, error }: { prefix: string; setPrefix: (p: string) => void; value: string; onChange: (v: string) => void; error?: string | null }) {
  const [countries, setCountries] = useState<Country[]>([{ country: 'KE', phonePrefix: '+254' }, { country: 'NG', phonePrefix: '+234' }]);
  useEffect(() => { api<Country[]>('/public/countries', { auth: false }).then((list) => { if (list.length) setCountries(list); }).catch(() => {}); }, []);
  return (
    <View style={{ gap: 8 }}>
      <Label>Country</Label>
      <View style={[s.row, { flexWrap: 'wrap' }]}>
        {countries.map((k) => {
          const on = k.phonePrefix === prefix;
          return (
            <Pressable key={k.country} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => setPrefix(k.phonePrefix)}
              style={{ minHeight: 48, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 14, borderWidth: 1.5, borderColor: on ? c.forest : '#C9D4CC', backgroundColor: on ? c.forest : c.white }}>
              <Text style={{ fontFamily: f.bold, fontSize: 15, color: on ? c.white : c.ink }}>{COUNTRY_NAMES[k.country] || k.country} {k.phonePrefix}</Text>
            </Pressable>
          );
        })}
      </View>
      <Field label="Phone number" value={value} onChangeText={onChange} keyboardType="phone-pad" autoComplete="tel" placeholder="712 000 000" error={error} hint={`We add ${prefix} for you.`} />
    </View>
  );
}
const fullPhone = (prefix: string, local: string) => { const d = local.replace(/\D/g, ''); return local.trim().startsWith('+') ? `+${d}` : `${prefix}${d.replace(/^0/, '')}`; };

export function Invite({ navigation }: P<'Invite'>) {
  const [prefix, setPrefix] = useState('+254');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const ok = phone.replace(/\D/g, '').length >= 8 && code.trim().length === 8;
  return (
    <Screen footer={<Button kind="cta" title="Continue" disabled={!ok} onPress={() => navigation.navigate('SetPin', { phone: fullPhone(prefix, phone), code: code.trim().toUpperCase() })} />}>
      <H1>Join your cooperative</H1>
      <Muted>Your cooperative office gave you an 8-character invitation code. Enter it with the phone number they have on file.</Muted>
      <PhoneField prefix={prefix} setPrefix={setPrefix} value={phone} onChange={setPhone} />
      <Field label="Invitation code" value={code} onChangeText={(t) => setCode(t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))} autoCapitalize="characters" autoCorrect={false} placeholder="8 characters" style={{ letterSpacing: 3, fontFamily: f.extra }} />
    </Screen>
  );
}

export function SetPin({ route, navigation }: P<'SetPin'>) {
  const { start } = useSession();
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [step, setStep] = useState<1 | 2>(1);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (first !== second) { setError('The two PINs do not match. Start again.'); setFirst(''); setSecond(''); setStep(1); return; }
    setBusy(true); setError(null);
    try {
      const r = await api<{ token: string }>('/auth/member/accept-invitation', { method: 'POST', auth: false, body: { phone: route.params.phone, code: route.params.code, pin: first, device: 'android' } });
      await start(route.params.phone, r.token);
    } catch (e: any) {
      setError(e.message);
      if (e instanceof ApiError && e.code === 'WEAK_PIN') { setFirst(''); setSecond(''); setStep(1); }
      else if (e instanceof ApiError && ['BAD_INVITE', 'INVITE_USED', 'INVITE_EXPIRED'].includes(e.code)) navigation.goBack();
    } finally { setBusy(false); }
  };

  return (
    <Screen footer={step === 1
      ? <Button kind="cta" title="Continue" disabled={first.length !== 6} onPress={() => { setError(null); setStep(2); }} />
      : <Button kind="cta" title="Create PIN and finish" loading={busy} disabled={second.length !== 6} onPress={submit} />}>
      <H1>{step === 1 ? 'Create your PIN' : 'Enter it again'}</H1>
      <Muted>{step === 1 ? 'Choose 6 digits only you know. You will use it to open the app and to approve payments.' : 'Type the same 6 digits to confirm.'}</Muted>
      <Gap h={6} />
      {step === 1 ? <PinInput key="a" value={first} onChange={setFirst} /> : <PinInput key="b" value={second} onChange={setSecond} />}
      {error ? <Alert tone="err">{error}</Alert> : null}
      <Muted style={{ fontSize: 14 }}>Avoid easy PINs like 123456 or 111111.</Muted>
    </Screen>
  );
}

export function Login({ navigation }: P<'Login'>) {
  const { start, phone: lastPhone } = useSession();
  const known = lastPhone?.match(/^(\+\d{3})(\d+)$/);
  const [prefix, setPrefix] = useState(known?.[1] ?? '+254');
  const [phone, setPhone] = useState(known?.[2] ?? '');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true); setError(null);
    const e164 = fullPhone(prefix, phone);
    try {
      const r = await api<{ token: string }>('/auth/member/login', { method: 'POST', auth: false, body: { phone: e164, pin, device: 'android' } });
      await start(e164, r.token);
    } catch (e: any) { setError(e.message); setPin(''); } finally { setBusy(false); }
  };

  return (
    <Screen footer={<Button kind="cta" title="Log in" loading={busy} disabled={pin.length !== 6 || phone.replace(/\D/g, '').length < 8} onPress={submit} />}>
      <H1>Log in</H1>
      <PhoneField prefix={prefix} setPrefix={setPrefix} value={phone} onChange={setPhone} />
      <Label>Your 6-digit PIN</Label>
      <PinInput value={pin} onChange={setPin} autoFocus={false} />
      {error ? <Alert tone="err">{error}</Alert> : null}
      <LinkText title="I have an invitation code" onPress={() => navigation.replace('Invite')} />
      <Muted style={{ fontSize: 14 }}>Forgot your PIN? Ask your cooperative office for a new invitation code.</Muted>
    </Screen>
  );
}

/** Shown when the app is reopened with a saved session. */
export function Unlock() {
  const { unlock, signOut, phone } = useSession();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (pin.length !== 6 || busy) return;
    (async () => {
      setBusy(true); setError(null);
      try { await unlock(pin); } catch (e: any) { setError(e.message); setPin(''); } finally { setBusy(false); }
    })();
  }, [pin, busy, unlock]);

  return (
    <Screen>
      <Gap h={24} /><Logo height={56} />
      <H1>Welcome back</H1>
      <Muted>Enter your PIN to open Kooptrust{phone ? ` for ${phone.slice(0, 5)}••••${phone.slice(-2)}` : ''}.</Muted>
      <Gap h={6} />
      <PinInput value={pin} onChange={setPin} error={error} />
      {busy ? <Loading label="Checking…" /> : null}
      <Card><T style={{ fontSize: 15 }}>Not you, or forgot your PIN?</T><LinkText title="Log out of this phone" onPress={signOut} /></Card>
    </Screen>
  );
}
