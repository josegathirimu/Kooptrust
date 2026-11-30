// M-14 What are you paying? · M-15 Enter amount · M-16 Payment method · M-18 Crypto quote · M-19 Payment result
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, Modal, Pressable, Text, View } from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import { useFocusEffect } from '@react-navigation/native';
import { api, type Home, type Payment, type WalletInfo } from '../lib/api';
import { getWalletState, payInstruction, type WalletState } from '../lib/wallet';
import { useSession } from '../session';
import { POLL_MS } from '../config';
import { Alert, AmountInput, Button, Card, Chip, ErrorState, Field, Gap, H1, H2, Icon, KeyValue, LinkText, Loading, Mono, Muted, PAYMENT_LABEL, PinInput, Row, Screen, SimChip, T, TestnetChip, Tracker } from '../components/ui';
import { c, dayMonth, f, money, parseAmount, trimAsset } from '../theme';
import { useLoad } from './HomeScreens';

/** Asks for the PIN before a sensitive action. Resolves through onConfirmed only when the server accepts it. */
export function PinConfirm({ visible, title, sentence, onCancel, onConfirmed }: { visible: boolean; title: string; sentence: string; onCancel: () => void; onConfirmed: () => void }) {
  const { confirmPin } = useSession();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!visible) { setPin(''); setError(null); } }, [visible]);
  useEffect(() => {
    if (pin.length !== 6 || busy) return;
    (async () => {
      setBusy(true);
      try { await confirmPin(pin); onConfirmed(); } catch (e: any) { setError(e.message); setPin(''); } finally { setBusy(false); }
    })();
  }, [pin, busy, confirmPin, onConfirmed]);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: 'rgba(16,33,27,0.5)', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: c.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 22, gap: 14 }}>
          <H2>{title}</H2>
          <T>{sentence}</T>
          <PinInput value={pin} onChange={setPin} error={error} />
          {busy ? <Muted style={{ textAlign: 'center' }}>Checking…</Muted> : null}
          <Button kind="outline" title="Cancel" onPress={onCancel} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const DueRow = ({ title, sub, amount, onPress }: { title: string; sub: string; amount: string; onPress: () => void }) => (
  <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, backgroundColor: c.white, borderWidth: 1, borderColor: pressed ? c.emerald : c.line, borderRadius: 18, padding: 16, minHeight: 72 }]}>
    <View style={{ flex: 1 }}><Text style={{ fontFamily: f.bold, fontSize: 17, color: c.ink }}>{title}</Text><Muted style={{ fontSize: 14 }}>{sub}</Muted></View>
    <Text style={{ fontFamily: f.extra, fontSize: 16, color: c.ink }}>{amount}</Text>
  </Pressable>
);

export function PayChooseScreen({ navigation }: any) {                       // M-14
  const { data, error, refreshing, reload } = useLoad(() => api<Home>('/member/home'));
  if (!data) return error ? <ErrorState message={error} onRetry={reload} /> : <Loading />;
  const sym = data.tenant.symbol;
  const plan = data.contribution;
  const loan = data.member.loans.find((l) => l.balanceMinor > 0);
  const due = plan ? Math.max(plan.amountMinor - plan.paidMinor, 0) : 0;
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <H1>What are you paying?</H1>
      {plan ? <DueRow title={plan.planName} sub={due > 0 ? `Due by day ${plan.dueDay} this month` : 'Paid this month · pay extra'} amount={money(due > 0 ? due : plan.amountMinor, sym)}
        onPress={() => navigation.navigate('PayAmount', { purpose: 'CONTRIBUTION', amountMinor: due > 0 ? due : plan.amountMinor })} /> : null}
      {loan ? <DueRow title="Loan repayment" sub={`${loan.product} · due ${dayMonth(loan.nextDue)}`} amount={money(Math.min(loan.instalmentMinor, loan.balanceMinor), sym)}
        onPress={() => navigation.navigate('PayAmount', { purpose: 'LOAN_REPAYMENT', loanId: loan.id, amountMinor: Math.min(loan.instalmentMinor, loan.balanceMinor), maxMinor: loan.balanceMinor })} /> : null}
      {!plan && !loan ? <Card><Muted>Nothing to pay right now.</Muted></Card> : null}
      <LinkText title="See your earlier payments" onPress={() => navigation.navigate('Activity')} />
    </Screen>
  );
}

export function PayAmountScreen({ route, navigation }: any) {                // M-15 + M-16
  const { purpose, loanId = null, amountMinor, maxMinor = null } = route.params;
  const { session } = useSession();
  const tenant = session!.tenant;
  const sym = tenant.symbol;
  const [text, setText] = useState((amountMinor / 100).toFixed(2));
  const [wallet, setWallet] = useState<WalletState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useFocusEffect(useCallback(() => { getWalletState(session!.memberId).then(setWallet).catch(() => setWallet(null)); }, [session]));

  const minor = parseAmount(text);
  const amountError = minor == null || minor <= 0 ? 'Enter an amount, for example 2,000.00' : maxMinor != null && minor > maxMinor ? `That is more than the ${money(maxMinor, sym)} you owe.` : null;
  const label = purpose === 'LOAN_REPAYMENT' ? 'your loan' : 'Monthly Savings';

  const getQuote = async () => {
    setBusy(true); setError(null);
    try {
      const p = await api<Payment>('/member/payments', { method: 'POST', body: { purpose, loanId, amountMinor: minor } });
      navigation.replace('Payment', { id: p.id });
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <Screen footer={wallet?.ready
      ? <Button kind="cta" title="Get quote" loading={busy} disabled={!!amountError} onPress={getQuote} />
      : <Button kind="cta" title="Set up my wallet first" onPress={() => navigation.navigate('Tabs', { screen: 'Wallet' })} />}>
      <H1>{purpose === 'LOAN_REPAYMENT' ? 'Loan repayment' : 'Monthly savings'}</H1>
      <AmountInput symbol={sym} value={text} onChangeText={setText} error={text ? amountError : null} hint={maxMinor != null ? `Up to ${money(maxMinor, sym)} outstanding` : undefined} />
      <Text style={{ fontFamily: f.bold, fontSize: 16, color: c.ink }}>Payment method</Text>
      {tenant.cryptoEnabled ? (
        <View style={{ borderWidth: 2, borderColor: c.emerald, backgroundColor: '#F3FAF6', borderRadius: 18, padding: 16, gap: 6 }} accessibilityRole="radio" accessibilityState={{ selected: true }}>
          <Row style={{ justifyContent: 'space-between' }}><Text style={{ fontFamily: f.bold, fontSize: 17, color: c.ink }}>Crypto · Stellar</Text><TestnetChip /></Row>
          <Muted style={{ fontSize: 15 }}>Pay from the wallet in this app. You will see the exact amount, fee and rate before you approve.</Muted>
        </View>
      ) : <Alert tone="info">Your cooperative has not enabled crypto payments.</Alert>}
      <View style={{ borderWidth: 1, borderColor: c.line, backgroundColor: c.white, borderRadius: 18, padding: 16, opacity: 0.7 }}>
        <Text style={{ fontFamily: f.bold, fontSize: 17, color: c.ink }}>{tenant.mobileMoneyLabel} · Cash at office</Text>
        <Muted style={{ fontSize: 15 }}>Pay at your cooperative office. The teller records it and it appears in your transactions.</Muted>
      </View>
      {wallet && !wallet.ready ? <Alert tone="warn">Your wallet is not ready yet. Set it up once, then come back to pay.</Alert> : null}
      {error ? <Alert tone="err">{error}</Alert> : null}
      <Muted style={{ fontSize: 14 }}>You are paying into {label}.</Muted>
    </Screen>
  );
}

function useCountdown(iso: string | undefined) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!iso) return;
    const tick = () => setLeft(Math.max(0, Math.floor((new Date(iso).getTime() - Date.now()) / 1000)));
    tick(); const id = setInterval(tick, 1000); return () => clearInterval(id);
  }, [iso]);
  return { left, text: `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}` };
}

const NEXT_STEP: Record<string, string> = {
  PENDING_CONFIRMATION: 'Your payment was sent. We are waiting for the network to confirm it. This usually takes a few seconds.',
  UNDERPAID: 'Less than the amount due arrived. Nothing has been credited yet. Your cooperative office will credit what arrived or refund it.',
  OVERPAID: 'More than the amount due arrived. Nothing has been credited yet. Your cooperative office will review it.',
  LATE: 'Your payment arrived after the quote expired. Nothing has been credited yet. Your cooperative office will review it.',
  WRONG_ASSET: 'A different asset was sent, so it cannot be credited. Your cooperative office will review a refund.',
  EXPIRED: 'The quote ran out before a payment was seen. Nothing was taken. Get a new quote to try again.',
  FAILED: 'The payment did not go through. Nothing was taken. You can try again.',
  LEDGER_EXCEPTION: 'Your payment arrived but could not be added to your account automatically. Your cooperative office has been alerted. You do not need to pay again.',
  REFUND_DUE: 'Your cooperative office has marked this payment for refund.',
};

export function PaymentScreen({ route, navigation }: any) {                  // M-18 + M-19
  const { session } = useSession();
  const sym = session!.tenant.symbol;
  const id: string = route.params.id;
  const [p, setP] = useState<Payment | null>(null);
  const [wallet, setWallet] = useState<WalletState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [askPin, setAskPin] = useState(false);
  const [sending, setSending] = useState(false);
  const [other, setOther] = useState(false);
  const [hash, setHash] = useState('');
  const [busy, setBusy] = useState(false);
  const sendingRef = useRef(false);

  const load = useCallback(async () => {
    try { setP(await api<Payment>(`/member/payments/${id}`)); setLoadError(null); } catch (e: any) { setLoadError(e.message); }
  }, [id]);
  useFocusEffect(useCallback(() => {
    load(); getWalletState(session!.memberId).then(setWallet).catch(() => {});
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [load, session]));

  const { left, text: countdown } = useCountdown(p?.quoteExpiresAt);
  if (!p) return loadError ? <ErrorState message={loadError} onRetry={load} /> : <Loading />;
  const what = p.purpose === 'LOAN_REPAYMENT' ? 'your loan' : 'Monthly Savings';
  const balance = Number(wallet?.info.balances[p.assetCode] ?? 0);
  const enough = balance >= Number(p.assetAmount);

  // Signs on this phone, submits to the Stellar network, then tells the server the transaction hash.
  const signAndSend = async () => {
    setAskPin(false);
    if (sendingRef.current || !wallet) return;
    sendingRef.current = true; setSending(true); setError(null);
    try {
      const res = await payInstruction(session!.memberId, wallet.info as WalletInfo, p);
      setP(await api<Payment>(`/member/payments/${p.id}/submitted`, { method: 'POST', body: { txHash: res.hash } }));
    } catch (e: any) {
      setError(e.message);
      // A definite rejection is recorded as FAILED; a network drop is left open because the payment may still land.
      if (e?.code === 'HORIZON') api(`/member/payments/${p.id}/failed`, { method: 'POST', body: { reason: e.message } }).then(setP).catch(() => {});
    } finally { sendingRef.current = false; setSending(false); }
  };
  const act = async (fn: () => Promise<any>) => { setBusy(true); setError(null); try { await fn(); await load(); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };

  if (p.status === 'AWAITING_PAYMENT') {
    return (
      <Screen footer={<>
        <Button kind="cta" title={sending ? 'Sending…' : `Pay ${trimAsset(p.assetAmount)} ${p.assetCode}`} loading={sending} disabled={!wallet?.ready || !enough || left === 0} onPress={() => setAskPin(true)} />
        {!sending ? <LinkText title={other ? 'Hide other wallet option' : 'I will pay from another wallet'} onPress={() => setOther(!other)} style={{ textAlign: 'center' }} /> : null}
      </>}>
        <H1>Check and approve</H1>
        <Card>
          <Muted>You are paying</Muted>
          <Text style={{ fontFamily: f.display, fontSize: 32, lineHeight: 38, color: c.forest }}>{money(p.amountMinor, sym)}</Text>
          <Muted>into {what}</Muted>
          <View style={{ borderTopWidth: 1, borderColor: c.lineSoft, paddingTop: 8 }}>
            <KeyValue label="Fee" value={money(p.feeMinor, sym)} />
            <KeyValue label="Rate" value={`1 ${p.assetCode} = ${money(p.rateMinorPerAsset, sym)}`} />
            <KeyValue label="You send" value={`${trimAsset(p.assetAmount)} ${p.assetCode}`} />
            <KeyValue label="Credited" value={money(p.amountMinor, sym)} />
          </View>
          <Row><SimChip /><Muted style={{ fontSize: 14, flex: 1 }}>Rate and fee come from a simulated provider in this version.</Muted></Row>
        </Card>
        <Alert tone={left > 60 ? 'info' : 'warn'}>{left > 0 ? `This quote is valid for ${countdown}.` : 'This quote has expired. We are getting its final status…'}</Alert>
        {wallet && !wallet.ready ? <Alert tone="warn">Your wallet is not ready on this phone. Open the Wallet tab to finish setting it up.</Alert>
          : wallet && !enough ? <><Alert tone="warn">Your wallet has {trimAsset(String(balance))} {p.assetCode}. You need {trimAsset(p.assetAmount)}.</Alert><Button small kind="outline" title="Add funds to my wallet" onPress={() => navigation.navigate('Tabs', { screen: 'Wallet' })} /></> : null}
        {error ? <Alert tone="err">{error}</Alert> : null}

        {other ? (
          <Card>
            <Row><Text style={{ fontFamily: f.bold, fontSize: 16, color: c.ink, flex: 1 }}>Pay from another Stellar wallet</Text><TestnetChip /></Row>
            <Alert tone="warn">Send only {p.assetCode} on the Stellar test network, with the reference. Anything else cannot be credited.</Alert>
            <Muted style={{ fontSize: 14 }}>Send to</Muted><Mono>{p.destination}</Mono>
            <Button small kind="outline" title="Copy address" onPress={() => Clipboard.setString(p.destination)} />
            <Muted style={{ fontSize: 14 }}>Reference (memo, required)</Muted><Text selectable style={{ fontFamily: f.extra, fontSize: 20, letterSpacing: 1, color: c.ink }}>{p.memo}</Text>
            <Button small kind="outline" title="Copy reference" onPress={() => Clipboard.setString(p.memo)} />
            <Field label="Transaction hash (after you send)" value={hash} onChangeText={setHash} autoCapitalize="none" autoCorrect={false} placeholder="64 characters" />
            <Button small title="Check this transaction" loading={busy} disabled={!hash.trim()} onPress={() => act(() => api(`/member/payments/${p.id}/check`, { method: 'POST', body: { txHash: hash.trim() } }))} />
          </Card>
        ) : null}

        <PinConfirm visible={askPin} title="Approve payment" sentence={`You are paying ${money(p.amountMinor, sym)} into ${what} by sending ${trimAsset(p.assetAmount)} ${p.assetCode} from your wallet.`} onCancel={() => setAskPin(false)} onConfirmed={signAndSend} />
      </Screen>
    );
  }

  const good = p.status === 'CONFIRMED', wait = p.status === 'PENDING_CONFIRMATION';
  const [tone, label] = PAYMENT_LABEL[p.status];
  const done = wait ? 2 : good ? (p.ledger?.anchorStatus === 'ANCHORED' ? 5 : 4) : p.receivedAmount != null ? 2 : 1;
  return (
    <Screen footer={<>
      {good && p.ledger ? <Button kind="cta" title="View receipt" onPress={() => navigation.navigate('Receipt', { id: p.ledger!.id })} /> : null}
      {p.status === 'EXPIRED' || p.status === 'FAILED' ? <Button kind="cta" title={p.status === 'EXPIRED' ? 'Get a new quote' : 'Try again'} loading={busy} onPress={() => act(() => api(`/member/payments/${p.id}/refresh-quote`, { method: 'POST' }))} /> : null}
      <Button kind="outline" title="Back to Home" onPress={() => navigation.navigate('Tabs', { screen: 'Home' })} />
    </>}>
      <View style={{ alignItems: 'center', gap: 10, paddingTop: 8 }}>
        <View style={{ width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center', backgroundColor: good ? c.mint : wait ? c.infoBg : c.errBg }}>
          <Icon name={good ? 'shield' : wait ? 'clock' : 'alert'} size={34} color={good ? c.okFg : wait ? c.infoFg : c.errFg} />
        </View>
        <H1 style={{ textAlign: 'center' }}>{good ? 'Payment received' : wait ? 'Confirming…' : label}</H1>
        <T style={{ textAlign: 'center', color: c.muted }}>{good && p.ledger ? `${money(p.ledger.amountMinor, sym)} was added to ${what}.` : NEXT_STEP[p.status] ?? ''}</T>
        {!good && !wait ? <Chip tone={tone} label="Nothing was credited" /> : null}
      </View>
      {p.delayed ? <Alert tone="warn">This is taking longer than usual. You do not need to pay again; we keep checking.</Alert> : null}
      {error ? <Alert tone="err">{error}</Alert> : null}
      <Card><Tracker steps={['Quote', 'Payment sent', 'Confirmed on the network', 'Added to your account', 'Sealed on-chain']} done={done} blocked={!good && !wait} /></Card>
      {p.stellarTxHash ? (
        <Card>
          <Row style={{ justifyContent: 'space-between' }}><Muted style={{ fontSize: 14 }}>Stellar transaction</Muted><TestnetChip /></Row>
          <Mono>{p.stellarTxHash}</Mono>
          {p.explorerUrl ? <LinkText title="View on the public ledger" onPress={() => Linking.openURL(p.explorerUrl!)} /> : null}
        </Card>
      ) : null}
      <Gap h={2} /><Muted style={{ fontSize: 14, textAlign: 'center' }}>Reference {p.memo}</Muted>
    </Screen>
  );
}
