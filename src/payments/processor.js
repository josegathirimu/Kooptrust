// Confirmation handling + reconciliation: maps a confirmed testnet payment to exactly one ledger entry.
//
// Safeguards
//   * Duplicate-event protection - an on-chain payment operation id is processed at most once
//     (payment_events primary key, claimed with INSERT .. ON CONFLICT DO NOTHING inside the transaction).
//   * Ledger idempotency - a payment intent can produce at most one ledger posting
//     (idempotency key + UNIQUE payment_intent_id), even if two different events race.
//   * Validation - destination, asset code AND issuer, amount, reference (memo) and quote expiry.
//   * Exceptions - anything that does not validate is parked in an explicit state, never credited silently.
import { logActivity } from '../db.js';
import { postTransaction } from '../ledger/ledger.js';
import { fromStroops } from '../stellar/amounts.js';
import { decorate, getIntent, setStatus, PaymentError } from './intents.js';
import { fiatValue, recordRampOrder } from './ramp-mock.js';

const now = () => new Date().toISOString();
const SYSTEM = 'system:payment-service';

const logDelivery = (db, tenantId, sourceEventId, channel, result, detail = null) =>
  db.run('INSERT INTO payment_event_deliveries(tenant_id, source_event_id, channel, result, detail, at) VALUES ($1,$2,$3,$4,$5,$6)', [tenantId, sourceEventId, channel, result, detail, now()]);

async function postForIntent(db, intent, amountMinor, evt, actor = SYSTEM, actorUser = null) {
  const posted = await postTransaction(db, {
    tenantId: intent.tenant_id,
    type: intent.purpose === 'LOAN_REPAYMENT' ? 'LOAN_REPAYMENT' : 'CONTRIBUTION',
    memberId: intent.member_id, loanId: intent.loan_id, amountMinor, method: 'STELLAR_TESTNET',
    reference: `Stellar testnet payment ${intent.memo}`, recordedBy: actor, recordedByUser: actorUser,
    idempotencyKey: `payment-intent:${intent.id}`, paymentIntentId: intent.id,
    settlement: { network: intent.network, txHash: evt.txHash, asset: `${intent.asset_code}:${intent.asset_issuer}`, assetAmount: fromStroops(evt.amountStroops) },
  });
  // MOCK off-ramp: where a licensed provider would convert the asset to local currency. Bookkeeping only.
  if (!posted.duplicate) {
    await recordRampOrder(db, {
      tenantId: intent.tenant_id, kind: 'OFFRAMP', intentId: intent.id, memberId: intent.member_id, fiatMinor: amountMinor, currency: intent.currency,
      assetCode: intent.asset_code, assetStroops: evt.amountStroops, rate: intent.rate_minor_per_asset, feeMinor: intent.fee_minor,
      stellarTxHash: evt.txHash, note: 'Simulated conversion of the received test asset to local currency. No real funds moved.',
    });
  }
  return posted;
}

/**
 * @param tenant { id, treasury_public_key }
 * @param evt { sourceEventId, txHash, memo, to, from, assetCode, assetIssuer, amountStroops, successful, createdAt }
 */
export function processPaymentEvent(db, tenant, evt, { channel = 'horizon-poll' } = {}) {
  if (evt.to !== tenant.treasury_public_key) return Promise.resolve({ outcome: 'IGNORED_NOT_FOR_TREASURY' });
  const assetLabel = evt.assetIssuer ? `${evt.assetCode}:${evt.assetIssuer}` : evt.assetCode;

  return db.tx(async (t) => {
    // Claim the event. If another worker (or an earlier delivery) already has it, this is a duplicate.
    const claimed = await t.run(`INSERT INTO payment_events(source_event_id, tenant_id, tx_hash, memo, asset, amount_stroops, payer, outcome, occurred_at, processed_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'PROCESSING',$8,$9) ON CONFLICT (source_event_id) DO NOTHING`,
    [evt.sourceEventId, tenant.id, evt.txHash, evt.memo ?? null, assetLabel, evt.amountStroops, evt.from ?? null, evt.createdAt ?? null, now()]);
    if (!claimed) {
      const seen = await t.one('SELECT intent_id, outcome FROM payment_events WHERE source_event_id = $1', [evt.sourceEventId]);
      await logDelivery(t, tenant.id, evt.sourceEventId, channel, 'DUPLICATE_IGNORED', `Already processed as ${seen?.outcome}`);
      return { outcome: 'DUPLICATE_IGNORED', firstOutcome: seen?.outcome, intentId: seen?.intent_id ?? null };
    }

    // Lock the intent so two different events for the same reference cannot both be treated as "first".
    const row = evt.memo ? await t.one('SELECT * FROM payment_intents WHERE memo = $1 AND tenant_id = $2 FOR UPDATE', [evt.memo, tenant.id]) : null;
    const intent = decorate(row);

    const finish = async (outcome, detail, status = null, extra = {}) => {
      await t.run('UPDATE payment_events SET intent_id = $1, outcome = $2, detail = $3 WHERE source_event_id = $4', [intent?.id ?? null, outcome, detail, evt.sourceEventId]);
      if (intent && status) {
        await setStatus(t, intent.id, status, { status_reason: detail, stellar_tx_hash: evt.txHash, received_stroops: evt.amountStroops, payer_account: evt.from ?? null, ...extra });
      }
      await logDelivery(t, tenant.id, evt.sourceEventId, channel, 'PROCESSED', outcome);
      await logActivity(t, { tenantId: tenant.id, actor: SYSTEM, action: `PAYMENT_EVENT_${outcome}`, entity: 'payment_intent', entityId: intent?.id ?? null, detail });
      return { outcome, detail, intentId: intent?.id ?? null };
    };

    if (!intent) return finish('UNMATCHED', evt.memo ? `No payment is waiting for reference "${evt.memo}".` : 'Payment arrived without a reference (memo).');

    // A second on-chain payment for a reference that was already handled is never credited again.
    if (intent.ledger_tx_id || !['AWAITING_PAYMENT', 'PENDING_CONFIRMATION', 'EXPIRED', 'FAILED'].includes(intent.status)) {
      return finish('DUPLICATE_PAYMENT', `Reference ${intent.memo} was already handled (${intent.status}). This extra payment was not credited and needs a refund decision.`);
    }
    if (!evt.successful) return finish('FAILED', 'The transaction failed on Stellar testnet. Nothing was credited.', 'FAILED');

    if (evt.assetCode !== intent.asset_code || evt.assetIssuer !== intent.asset_issuer) {
      return finish('WRONG_ASSET', `Received ${fromStroops(evt.amountStroops)} ${evt.assetCode}, but this payment must be made in ${intent.asset_code} from the approved issuer. Nothing was credited.`, 'WRONG_ASSET');
    }
    if (evt.createdAt && evt.createdAt > intent.quote_expires_at) {
      return finish('LATE', 'The payment was made after the quote expired. It has not been credited and is waiting for staff review.', 'LATE');
    }
    if (evt.amountStroops < intent.asset_amount_stroops) {
      return finish('UNDERPAID', `Received ${fromStroops(evt.amountStroops)} of ${intent.asset_amount} ${intent.asset_code}. Nothing was credited yet.`, 'UNDERPAID');
    }
    if (evt.amountStroops > intent.asset_amount_stroops) {
      return finish('OVERPAID', `Received ${fromStroops(evt.amountStroops)} but only ${intent.asset_amount} ${intent.asset_code} was due. Nothing was credited yet.`, 'OVERPAID');
    }

    // Valid, confirmed testnet payment -> post to the ledger exactly once.
    let posted;
    try {
      posted = await postForIntent(t, intent, intent.amount_minor, evt);
    } catch (err) {
      // "External payment succeeded but internal posting failed" - keep the evidence, alert staff.
      return finish('LEDGER_EXCEPTION', `Payment confirmed on testnet but could not be posted: ${err.message}`, 'LEDGER_EXCEPTION');
    }
    return {
      ...(await finish('CONFIRMED', `Confirmed on Stellar testnet and posted to the ledger as ${posted.receipt_no}.`, 'CONFIRMED', { ledger_tx_id: posted.id })),
      ledgerTxId: posted.id, receiptNo: posted.receipt_no,
    };
  });
}

/** Staff decision on an exception. Requires a reason; both outcomes are recorded. */
export async function resolveException(db, tenantId, intentId, { action, reason, actor = 'Treasurer', actorUser = null }) {
  if (!reason || !String(reason).trim()) throw new PaymentError('REASON_REQUIRED', 'A reason is required.');
  return db.tx(async (t) => {
    const intent = decorate(await t.one('SELECT * FROM payment_intents WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [intentId, tenantId]));
    if (!intent) throw new PaymentError('NOT_FOUND', 'Payment not found.');
    if (!intent.is_exception) throw new PaymentError('BAD_STATE', 'Only payments in an exception state can be resolved.');
    const log = (action2, detail) => logActivity(t, { tenantId, userId: actorUser, actor, action: action2, entity: 'payment_intent', entityId: intentId, detail });

    if (action === 'REFUND') {
      await setStatus(t, intentId, 'REFUND_DUE', { resolution: 'REFUND_RECORDED', resolved_by: actor, resolved_reason: reason });
      await log('PAYMENT_EXCEPTION_REFUND_RECORDED', reason);
      return getIntent(t, tenantId, intentId);
    }
    if (action === 'CREDIT_RECEIVED') {
      if (!['UNDERPAID', 'OVERPAID', 'LATE'].includes(intent.status)) throw new PaymentError('BAD_STATE', 'This exception can only be refunded.');
      // Credit the local-currency value of what actually arrived, at the quoted rate, less the quoted fee.
      const amountMinor = fiatValue(intent.received_stroops, intent.rate_minor_per_asset) - intent.fee_minor;
      if (amountMinor <= 0) throw new PaymentError('BAD_AMOUNT', 'The amount received does not cover the fee; refund it instead.');
      const posted = await postForIntent(t, intent, amountMinor, { txHash: intent.stellar_tx_hash, amountStroops: intent.received_stroops }, actor, actorUser);
      await setStatus(t, intentId, 'CONFIRMED', {
        ledger_tx_id: posted.id, resolution: 'CREDITED_RECEIVED_AMOUNT', resolved_by: actor, resolved_reason: reason,
        status_reason: `Exception resolved by ${actor}: credited the value actually received (${posted.receipt_no}).`,
      });
      await log('PAYMENT_EXCEPTION_CREDITED', { reason, amountMinor, receiptNo: posted.receipt_no });
      return getIntent(t, tenantId, intentId);
    }
    throw new PaymentError('BAD_ACTION', 'Unknown resolution.');
  });
}
