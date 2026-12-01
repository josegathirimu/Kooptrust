// M-08 Home, M-12 Transaction receipt (with "Verify this record"), and the More tab.
import React, { useCallback, useState } from 'react';
import { Linking, Modal, Pressable, Share, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { api, type Home as HomeData, type Tx, type VerifyResult, type Payment } from '../lib/api';
import { useSession } from '../session';
import { Alert, Button, Card, Chip, ErrorState, Gap, H1, H2, Icon, KeyValue, LinkText, Loading, Mono, Muted, PAYMENT_LABEL, Row, Screen, Seal, T, TestnetChip } from '../components/ui';
import { c, dateTime, dayMonth, f, money, trimAsset } from '../theme';

/** Load on focus, pull to refresh, keep the last good data on screen while refreshing. */
export function useLoad<D>(loader: () => Promise<D>, deps: unknown[] = []) {
  const [data, setData] = useState<D | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async (pull = false) => {
    if (pull) setRefreshing(true);
    try { setData(await loader()); setError(null); } catch (e: any) { setError(e.message); } finally { setRefreshing(false); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  return { data, error, refreshing, reload: () => load(true), setData };
}

const TxRow = ({ t, symbol, onPress }: { t: Tx; symbol: string; onPress: () => void }) => {
  const out = t.type === 'WITHDRAWAL' || t.type === 'REVERSAL';
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [{ flexDirection: 'row', justifyContent: 'space-between', gap: 10, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: c.lineSoft, opacity: pressed ? 0.6 : 1 }]}>
      <View style={{ flex: 1 }}><Text style={{ fontFamily: f.bold, fontSize: 16, color: c.ink }}>{t.typeLabel}</Text><Muted style={{ fontSize: 14 }}>{dayMonth(t.postedAt)} · {t.receiptNo}</Muted></View>
      <View style={{ alignItems: 'flex-end', gap: 4 }}><Text style={{ fontFamily: f.extra, fontSize: 16, color: out ? c.errFg : c.ink }}>{out ? '−' : ''}{money(t.amountMinor, symbol)}</Text><Seal status={t.anchorStatus} mini /></View>
    </Pressable>
  );
};

export function HomeScreen({ navigation }: any) {
  const { data, error, refreshing, reload } = useLoad(() => api<HomeData>('/member/home'));
  if (!data) return error ? <ErrorState message={error} onRetry={reload} /> : <Loading />;
  const { tenant, member, contribution } = data;
  const sym = tenant.symbol;
  const loan = member.loans.find((l) => l.balanceMinor > 0);
  const due = contribution && contribution.status !== 'PAID' ? contribution.amountMinor - contribution.paidMinor : 0;

  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      {error ? <Alert tone="warn">Showing your last loaded balances. {error}</Alert> : null}
      <View><Muted>Good day,</Muted><H1>{member.fullName.split(' ')[0]}</H1></View>

      {/* Balance card: the passbook page */}
      <View style={{ borderRadius: 22, backgroundColor: c.forest, padding: 20, paddingLeft: 34, overflow: 'hidden' }} accessible accessibilityLabel={`${contribution?.planName ?? 'Savings'} balance ${money(member.savingsMinor, sym)}`}>
        <View style={{ position: 'absolute', left: 20, top: 0, bottom: 0, width: 1, backgroundColor: 'rgba(243,177,63,0.35)' }} />
        {[1, 2, 3, 4, 5].map((i) => <View key={i} style={{ position: 'absolute', left: 0, right: 0, top: i * 28, height: 1, backgroundColor: 'rgba(141,198,63,0.14)' }} />)}
        <Text style={{ fontFamily: f.bold, fontSize: 15, color: c.onDarkMuted }}>{contribution?.planName ?? 'Savings'}</Text>
        <Text style={{ fontFamily: f.display, fontSize: 34, lineHeight: 42, color: c.white }} adjustsFontSizeToFit numberOfLines={1}>{money(member.savingsMinor, sym)}</Text>
        <Text style={{ fontFamily: f.medium, fontSize: 14, color: c.onDarkMuted }}>{tenant.shortName} · Member {member.memberNo}</Text>
      </View>

      {contribution ? (
        <Card>
          <Row style={{ justifyContent: 'space-between' }}><Text style={{ fontFamily: f.bold, fontSize: 16, color: c.ink }}>This month's contribution</Text>
            <Chip tone={contribution.status === 'PAID' ? 'ok' : contribution.status === 'PARTIAL' ? 'warn' : 'info'} label={contribution.status === 'PAID' ? 'Paid' : contribution.status === 'PARTIAL' ? 'Part paid' : 'Due'} /></Row>
          <Muted>{contribution.status === 'PAID' ? `You have paid ${money(contribution.paidMinor, sym)} this month.` : `${money(due, sym)} due by day ${contribution.dueDay}.`}</Muted>
          {due > 0 ? <Button small kind="cta" title={`Pay ${money(due, sym)}`} onPress={() => navigation.navigate('PayAmount', { purpose: 'CONTRIBUTION', amountMinor: due })} /> : null}
        </Card>
      ) : null}

      {loan ? (
        <Card>
          <Row style={{ justifyContent: 'space-between' }}><Text style={{ fontFamily: f.bold, fontSize: 16, color: c.ink }}>{loan.product}</Text><Chip tone="ok" label="Repaying" /></Row>
          <Text style={{ fontFamily: f.display, fontSize: 24, color: c.forest }}>{money(loan.balanceMinor, sym)}</Text>
          <Muted>Next repayment {money(Math.min(loan.instalmentMinor, loan.balanceMinor), sym)} due {dayMonth(loan.nextDue)}</Muted>
          <Button small kind="outline" title="Repay loan" onPress={() => navigation.navigate('PayAmount', { purpose: 'LOAN_REPAYMENT', loanId: loan.id, amountMinor: Math.min(loan.instalmentMinor, loan.balanceMinor) })} />
        </Card>
      ) : null}

      <Card style={{ gap: 0 }}>
        <Text style={{ fontFamily: f.bold, fontSize: 16, color: c.ink }}>Recent transactions</Text>
        {data.transactions.length === 0 ? <Muted style={{ paddingVertical: 14 }}>No transactions yet. Your first payment will show here.</Muted>
          : data.transactions.slice(0, 5).map((t) => <TxRow key={t.id} t={t} symbol={sym} onPress={() => navigation.navigate('Receipt', { id: t.id })} />)}
      </Card>
    </Screen>
  );
}

const SEAL_TEXT = {
  ANCHORED: 'This record was sealed on a public ledger. It cannot be changed without detection. Only a fingerprint of the record is stored there, never your name or details.',
  PENDING: 'Your transaction is safely recorded. Its fingerprint is waiting to be sealed on the public ledger, which usually takes under a minute.',
  FAILED: 'Your money is safe and your transaction is recorded. Only the public seal is delayed; the system keeps retrying.',
  MISMATCH: 'What is stored now is different from what was sealed, so it was changed after it was recorded. Show this to your cooperative office or its auditor.',
};
const VERDICT: Record<string, ['ok' | 'warn' | 'err', string, string]> = {
  VERIFIED: ['ok', 'Verified', 'This record is genuine and has not been changed since it was sealed.'],
  PENDING: ['warn', 'Not sealed yet', 'The record matches, but it has not been sealed on the public ledger yet. Check again in a minute.'],
  ANCHOR_FAILED: ['warn', 'Seal delayed', 'Sealing is delayed. Your record is safe. Check again shortly.'],
  MISMATCH: ['err', 'Does not match', 'This record no longer matches its sealed proof. Contact your cooperative office.'],
  CHAIN_UNAVAILABLE: ['warn', 'Try again', 'The public ledger could not be reached just now.'],
  NOT_FOUND: ['warn', 'Not found', 'This record could not be found.'],
};

export function ReceiptScreen({ route }: any) {
  const { session } = useSession();
  const sym = session!.tenant.symbol;
  const { data: t, error, reload } = useLoad(() => api<Tx>(`/member/transactions/${route.params.id}`), [route.params.id]);
  const [sheet, setSheet] = useState(false);
  const [verify, setVerify] = useState<VerifyResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  if (!t) return error ? <ErrorState message={error} onRetry={reload} /> : <Loading />;

  const runVerify = async () => {
    setBusy(true); setVerifyError(null);
    try { setVerify(await api<VerifyResult>(`/member/transactions/${t.id}/verify`)); reload(); } catch (e: any) { setVerifyError(e.message); } finally { setBusy(false); }
  };
  const share = () => Share.share({ message: `${session!.tenant.name}\nReceipt ${t.receiptNo}\n${t.typeLabel}: ${money(t.amountMinor, sym)}\n${dateTime(t.postedAt)}\nVerify this receipt in the Kooptrust app or on the Kooptrust website.` }).catch(() => {});
  const v = verify ? VERDICT[verify.status] : null;

  return (
    <Screen footer={<Button kind="outline" title="Share receipt" onPress={share} />}>
      <Card style={{ gap: 12 }}>
        <Text style={{ fontFamily: f.bold, fontSize: 16, color: c.ink }}>{session!.tenant.name}</Text>
        <Muted style={{ fontSize: 14 }}>Receipt {t.receiptNo}</Muted>
        <Text style={{ fontFamily: f.display, fontSize: 34, lineHeight: 40, color: c.forest }}>{money(t.amountMinor, sym)}</Text>
        <View>
          <KeyValue label="Type" value={t.typeLabel} /><KeyValue label="Method" value={t.methodLabel} /><KeyValue label="Time" value={dateTime(t.postedAt)} />
          {t.reference ? <KeyValue label="Reference" value={t.reference} /> : null}
          {t.settlementAssetAmount ? <KeyValue label="Paid with" value={`${trimAsset(t.settlementAssetAmount)} ${t.settlementAsset}`} /> : null}
        </View>
        {t.recordedBy && !t.recordedBy.startsWith('system') ? <Chip label={`Recorded by ${t.recordedBy}`} /> : null}
        <View style={{ borderTopWidth: 1, borderStyle: 'dashed', borderColor: '#C9D4CC' }} />
        <Seal status={verify?.status === 'MISMATCH' ? 'MISMATCH' : t.anchorStatus} anchoredAt={t.anchoredAt ? dateTime(t.anchoredAt) : null} onPress={() => setSheet(true)} />
        <Button small kind="primary" title="Verify this record" loading={busy} onPress={runVerify} />
      </Card>

      {verifyError ? <Alert tone="err">{verifyError}</Alert> : null}
      {verify && v ? (
        <Card>
          <View style={{ borderRadius: 14, padding: 14, backgroundColor: v[0] === 'ok' ? c.forest : v[0] === 'err' ? c.errFg : c.warnBg }}>
            <Text style={{ fontFamily: f.display, fontSize: 22, color: v[0] === 'warn' ? c.warnFg : c.white }}>{v[1]}</Text>
            <Text style={{ fontFamily: f.medium, fontSize: 15, lineHeight: 21, color: v[0] === 'warn' ? c.warnFg : c.white }}>{v[2]}</Text>
          </View>
          {verify.checks.map((k) => (
            <Row key={k.id} style={{ alignItems: 'flex-start' }}>
              <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: k.ok === false ? c.errFg : k.ok == null ? c.warnLine : c.emerald, marginTop: 2 }}>
                {k.ok ? <Icon name="check" size={14} color={c.white} /> : <Text style={{ color: c.white, fontFamily: f.extra }}>{k.ok === false ? '×' : '?'}</Text>}
              </View>
              <View style={{ flex: 1 }}><Text style={{ fontFamily: f.bold, fontSize: 15, color: c.ink }}>{k.label}</Text><Muted style={{ fontSize: 14 }}>{k.detail}</Muted></View>
            </Row>
          ))}
          {verify.anchor?.explorerUrl ? <LinkText title="See the seal on the public ledger" onPress={() => Linking.openURL(verify.anchor!.explorerUrl!)} /> : null}
        </Card>
      ) : null}

      <Modal visible={sheet} transparent animationType="slide" onRequestClose={() => setSheet(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(16,33,27,0.5)', justifyContent: 'flex-end' }} onPress={() => setSheet(false)}>
          <Pressable style={{ backgroundColor: c.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 22, gap: 12 }} onPress={() => {}}>
            <H2>What does this seal mean?</H2>
            <T>{SEAL_TEXT[verify?.status === 'MISMATCH' ? 'MISMATCH' : t.anchorStatus] ?? SEAL_TEXT.PENDING}</T>
            <Row><TestnetChip /><Muted style={{ fontSize: 14, flex: 1 }}>Records are currently sealed on the Stellar test network.</Muted></Row>
            <Button title="Got it" onPress={() => setSheet(false)} />
          </Pressable>
        </Pressable>
      </Modal>
    </Screen>
  );
}

export function ActivityScreen({ navigation }: any) {
  const { session } = useSession();
  const sym = session!.tenant.symbol;
  const { data, error, refreshing, reload } = useLoad(() => api<Payment[]>('/member/payments'));
  if (!data) return error ? <ErrorState message={error} onRetry={reload} /> : <Loading />;
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <H1>Your payments</H1>
      {data.length === 0 ? <Card><Muted>No payments yet. When you pay from the app, each payment and its status shows here.</Muted><Button small kind="cta" title="Make a payment" onPress={() => navigation.navigate('Tabs', { screen: 'Pay' })} /></Card>
        : <Card style={{ gap: 0 }}>{data.map((p) => {
          const [tone, label] = PAYMENT_LABEL[p.status];
          return (
            <Pressable key={p.id} accessibilityRole="button" onPress={() => navigation.navigate('Payment', { id: p.id })} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: c.lineSoft }}>
              <View style={{ flex: 1 }}><Text style={{ fontFamily: f.bold, fontSize: 16, color: c.ink }}>{p.purpose === 'LOAN_REPAYMENT' ? 'Loan repayment' : 'Contribution'}</Text><Muted style={{ fontSize: 14 }}>{dateTime(p.createdAt)}</Muted><Mono>{p.memo}</Mono></View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}><Text style={{ fontFamily: f.extra, fontSize: 16, color: c.ink }}>{money(p.amountMinor, sym)}</Text><Chip tone={tone} label={p.delayed ? `Delayed · ${label}` : label} /></View>
            </Pressable>
          );
        })}</Card>}
    </Screen>
  );
}

export function MoreScreen({ navigation }: any) {
  const { session, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  const t = session!.tenant;
  return (
    <Screen>
      <H1>More</H1>
      <Card>
        <Text style={{ fontFamily: f.bold, fontSize: 18, color: c.ink }}>{session!.user.fullName}</Text>
        <KeyValue label="Cooperative" value={t.name} /><KeyValue label="Phone" value={session!.user.phone} /><KeyValue label="Currency" value={`${t.currency} (${t.symbol})`} />
      </Card>
      <Card style={{ gap: 0 }}>
        {[['Your payments', () => navigation.navigate('Activity')], ['Wallet', () => navigation.navigate('Tabs', { screen: 'Wallet' })]].map(([label, go]) => (
          <Pressable key={label as string} accessibilityRole="button" onPress={go as () => void} style={{ minHeight: 52, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: c.lineSoft }}><Text style={{ fontFamily: f.bold, fontSize: 16, color: c.ink }}>{label as string}</Text></Pressable>
        ))}
      </Card>
      <Alert tone="info">On-chain records and crypto payments in this version use the Stellar test network. The test asset has no value.</Alert>
      <Gap h={4} />
      <Button kind="danger" title="Log out" loading={busy} onPress={async () => { setBusy(true); await signOut(); }} />
      <Muted style={{ fontSize: 14 }}>Logging out does not remove your wallet from this phone.</Muted>
    </Screen>
  );
}
