// The member's own Stellar wallet. The key is created and kept on this phone; Kooptrust never has it.
import React, { useCallback, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import { useFocusEffect } from '@react-navigation/native';
import { api } from '../lib/api';
import { getWalletState, replaceWallet, restoreWallet, revealRecoveryKey, setUpWallet, type SetupStep, type WalletState } from '../lib/wallet';
import { useSession } from '../session';
import { Alert, AmountInput, Button, Card, ErrorState, Field, H1, H2, KeyValue, LinkText, Loading, Mono, Muted, Row, Screen, SimChip, T, TestnetChip, Tracker } from '../components/ui';
import { c, f, money, parseAmount, trimAsset } from '../theme';
import { PinConfirm } from './PayScreens';

const STEPS: SetupStep[] = ['key', 'activate', 'trust'];

export function WalletScreen() {
  const { session } = useSession();
  const memberId = session!.memberId;
  const tenant = session!.tenant;
  const [w, setW] = useState<WalletState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [step, setStep] = useState<SetupStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [fiat, setFiat] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [pinFor, setPinFor] = useState<'reveal' | 'replace' | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreKey, setRestoreKey] = useState('');

  const load = useCallback(async (pull = false) => {
    if (pull) setRefreshing(true);
    try { setW(await getWalletState(memberId)); setLoadError(null); } catch (e: any) { setLoadError(e.message); } finally { setRefreshing(false); }
  }, [memberId]);
  useFocusEffect(useCallback(() => { load(); return () => setSecret(null); }, [load]));

  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name); setError(null); setNotice(null);
    try { await fn(); } catch (e: any) { setError(e.message); } finally { setBusy(null); setStep(null); await load(); }
  };
  const setup = () => run('setup', async () => { setW(await setUpWallet(memberId, setStep)); setNotice('Your wallet is ready.'); });
  const topUp = () => run('topup', async () => {
    const minor = parseAmount(fiat);
    if (!minor || minor <= 0) throw new Error('Enter an amount, for example 5,000.00');
    const r = await api<{ assetAmount: string }>('/member/wallet/onramp', { method: 'POST', body: { fiatMinor: minor } });
    setFiat(''); setNotice(`${trimAsset(r.assetAmount)} ${w!.info.asset.code} was added to your wallet.`);
  });
  const onPin = async () => {
    const what = pinFor; setPinFor(null);
    if (what === 'reveal') run('reveal', async () => setSecret(await revealRecoveryKey(memberId)));
    if (what === 'replace') run('replace', async () => { await replaceWallet(memberId); setW(await setUpWallet(memberId, setStep)); setNotice('A new wallet was created on this phone.'); });
  };

  if (!w) return loadError ? <ErrorState message={loadError} onRetry={() => load()} /> : <Loading />;
  const code = w.info.asset.code;
  const pins = <PinConfirm visible={!!pinFor} title={pinFor === 'reveal' ? 'Show recovery key' : 'Replace wallet'} sentence={pinFor === 'reveal' ? 'Enter your PIN to show the recovery key for this wallet.' : 'Enter your PIN to replace the wallet registered to your membership with a new one on this phone.'} onCancel={() => setPinFor(null)} onConfirmed={onPin} />;

  // A wallet is registered to this member but its key is not on this phone (new or reset phone).
  if (w.keyMissing) {
    return (
      <Screen onRefresh={() => load(true)} refreshing={refreshing}>
        <H1>Wallet</H1>
        <Alert tone="warn">Your membership already has a wallet, but its key is not on this phone. Kooptrust does not keep a copy.</Alert>
        <Card><Muted style={{ fontSize: 14 }}>Registered wallet</Muted><Mono>{w.info.publicKey}</Mono></Card>
        {error ? <Alert tone="err">{error}</Alert> : null}
        {restoring ? (
          <Card>
            <Field label="Recovery key" value={restoreKey} onChangeText={setRestoreKey} autoCapitalize="characters" autoCorrect={false} secureTextEntry placeholder="Starts with S, 56 characters" />
            <Button small title="Restore wallet" loading={busy === 'restore'} disabled={restoreKey.trim().length !== 56} onPress={() => run('restore', async () => { await restoreWallet(memberId, restoreKey, w.info.publicKey); setRestoreKey(''); setRestoring(false); setNotice('Wallet restored on this phone.'); })} />
          </Card>
        ) : <Button title="Restore with my recovery key" onPress={() => setRestoring(true)} />}
        <Button kind="danger" title="Create a new wallet instead" loading={busy === 'replace'} onPress={() => setPinFor('replace')} />
        <Muted style={{ fontSize: 14 }}>If you create a new wallet, anything left in the old wallet stays there and can only be reached with its recovery key.</Muted>
        {pins}
      </Screen>
    );
  }

  if (!w.ready) {
    const doneCount = (w.hasKey ? 1 : 0) + (w.hasKey && w.info.exists ? 1 : 0);
    const current = step ? STEPS.indexOf(step) : doneCount;
    return (
      <Screen onRefresh={() => load(true)} refreshing={refreshing} footer={<Button kind="cta" title={doneCount > 0 ? 'Finish setting up' : 'Set up my wallet'} loading={busy === 'setup'} onPress={setup} />}>
        <H1>Set up your wallet</H1>
        <T>To pay your cooperative with crypto, you need a wallet. It is created on this phone and only you control it.</T>
        <Card><Tracker steps={['Create a key on this phone', 'Activate it on the network', `Allow it to hold ${code}`]} done={current} /></Card>
        <Alert tone="info">Kooptrust never sees or stores your wallet key. After setup, write down your recovery key and keep it somewhere safe.</Alert>
        <Row><TestnetChip /><Muted style={{ fontSize: 14, flex: 1 }}>This version uses the Stellar test network. {code} is a test asset with no value.</Muted></Row>
        {error ? <Alert tone="err">{error}</Alert> : null}
      </Screen>
    );
  }

  return (
    <Screen onRefresh={() => load(true)} refreshing={refreshing}>
      {notice ? <Alert tone="ok">{notice}</Alert> : null}
      {error ? <Alert tone="err">{error}</Alert> : null}
      {w.info.unavailable ? <Alert tone="warn">Balances could not be loaded just now. Pull down to try again.</Alert> : null}
      <View style={{ borderRadius: 22, backgroundColor: c.forest, padding: 20, gap: 4 }}>
        <Text style={{ fontFamily: f.bold, fontSize: 15, color: c.onDarkMuted }}>{code} balance</Text>
        <Text style={{ fontFamily: f.display, fontSize: 34, lineHeight: 42, color: c.white }} adjustsFontSizeToFit numberOfLines={1}>{trimAsset(w.info.balances[code] ?? '0') || '0'}</Text>
        <Text style={{ fontFamily: f.medium, fontSize: 14, color: c.onDarkMuted }}>Test asset · no real value · {trimAsset(w.info.balances.XLM ?? '0')} test XLM for network fees</Text>
      </View>

      <Card>
        <Row style={{ justifyContent: 'space-between' }}><H2>Add funds</H2><SimChip /></Row>
        <Muted style={{ fontSize: 15 }}>Buy {code} with {tenant.mobileMoneyLabel}. In this version the {tenant.mobileMoneyLabel} step is simulated: no money leaves your account, and test {code} is issued to your wallet.</Muted>
        <AmountInput symbol={tenant.symbol} value={fiat} onChangeText={setFiat} hint={`Example: ${money(500000, tenant.symbol)}`} />
        <Button small title={`Add funds with ${tenant.mobileMoneyLabel}`} loading={busy === 'topup'} onPress={topUp} />
      </Card>

      <Card>
        <H2>Your wallet address</H2>
        <Mono>{w.info.publicKey}</Mono>
        <Row><Button small kind="outline" title="Copy address" style={{ flex: 1 }} onPress={() => { Clipboard.setString(w.info.publicKey!); setNotice('Address copied.'); }} />
          {w.info.explorerUrl ? <Button small kind="outline" title="View on ledger" style={{ flex: 1 }} onPress={() => Linking.openURL(w.info.explorerUrl!)} /> : null}</Row>
        <KeyValue label="Network" value={`Stellar ${w.info.network.toLowerCase()}`} />
      </Card>

      <Card>
        <H2>Recovery key</H2>
        <Muted style={{ fontSize: 15 }}>If you lose or change this phone, the recovery key is the only way to get this wallet back. Anyone who has it can spend from the wallet.</Muted>
        {secret ? <>
          <Alert tone="warn">Write this down and keep it private. Do not share it or send it to anyone, including Kooptrust staff.</Alert>
          <Mono style={{ fontSize: 15, lineHeight: 22 }}>{secret}</Mono>
          <Button small kind="outline" title="Hide" onPress={() => setSecret(null)} />
        </> : <Button small kind="outline" title="Show recovery key" loading={busy === 'reveal'} onPress={() => setPinFor('reveal')} />}
      </Card>
      <LinkText title="Replace this wallet with a new one" onPress={() => setPinFor('replace')} />
      {pins}
    </Screen>
  );
}
