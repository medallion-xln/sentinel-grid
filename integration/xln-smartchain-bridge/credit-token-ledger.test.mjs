import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import {
  XlnCreditTokenLedger,
  MICRO_XLN_PER_CREDIT,
  formatXLN,
  creditsToMicroXLN,
  sha256Hex,
} from './credit-token-ledger.mjs';
import { handleXlnSmartChainApi, anchorWorldGeneration } from './xln-api.mjs';

test('1 Credit === 1.000000 XLNDEV exact micro-unit precision', () => {
  assert.equal(MICRO_XLN_PER_CREDIT, 1_000_000);
  assert.equal(creditsToMicroXLN(1), 1_000_000);
  assert.equal(creditsToMicroXLN(2.5), 2_500_000);
  assert.equal(formatXLN(1_000_000), '1.000000');
  assert.equal(formatXLN(10_000), '0.010000');
});

test('Zero-extension mobile Ed25519 identity binding verifies real signatures and blocks replay/expiry', () => {
  let now = 1_700_000_000_000;
  const ledger = new XlnCreditTokenLedger({ initialCredits: 20, clock: () => now });
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  // Extract raw 32-byte Ed25519 public key from SPKI DER
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  const rawPubHex = spkiDer.subarray(spkiDer.length - 32).toString('hex');

  const ch = ledger.beginIdentityChallenge({
    accountId: 'mobile-user-1',
    publicKey: rawPubHex,
    scheme: 'ed25519',
  });
  assert.match(ch.payload, /MEDALLION_XLN_SMARTCHAIN_IDENTITY_V1/);
  assert.match(ch.payload, /network=XLNDEV/);

  // Bad signature rejected
  assert.throws(() => ledger.completeIdentityChallenge({
    challengeId: ch.challengeId,
    signature: '00'.repeat(64),
  }), /Invalid Ed25519 signature/);

  // Real Ed25519 signature accepted
  const sigHex = cryptoSign(null, Buffer.from(ch.payload, 'utf8'), privateKey).toString('hex');
  const bound = ledger.completeIdentityChallenge({
    challengeId: ch.challengeId,
    signature: sigHex,
  });
  assert.equal(bound.ok, true);
  assert.equal(bound.binding.scheme, 'ed25519');
  assert.equal(bound.binding.publicKey, rawPubHex);

  // Replay rejected
  assert.throws(() => ledger.completeIdentityChallenge({
    challengeId: ch.challengeId,
    signature: sigHex,
  }), /replay blocked/);

  // Expired challenge rejected (> 5 minutes)
  const ch2 = ledger.beginIdentityChallenge({
    accountId: 'mobile-user-1',
    publicKey: rawPubHex,
    scheme: 'ed25519',
  });
  now += 5 * 60 * 1000 + 1;
  assert.throws(() => ledger.completeIdentityChallenge({
    challengeId: ch2.challengeId,
    signature: cryptoSign(null, Buffer.from(ch2.payload, 'utf8'), privateKey).toString('hex'),
  }), /expired/);
});

test('Atomic reserve -> settle -> tamper-evident hash chain + refund on failed generation', () => {
  const ledger = new XlnCreditTokenLedger({ initialCredits: 10 });

  // Authorize mobile daily allowance of 5 XLN (5 credits)
  ledger.setDailyAllowance({ accountId: 'u1', enabled: true, dailyLimitCredits: 5 });

  // Reserve 2 XLN for a world generation
  const r1 = ledger.reserveCreditTokens({
    accountId: 'u1',
    action: 'world_generate',
    credits: 2,
    promptHash: sha256Hex('Put me in a dark cave'),
    enforceAllowance: true,
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.wallet.xlnAvailable, '8.000000');
  assert.equal(r1.wallet.xlnReserved, '2.000000');

  // Settle into Smart Chain receipt
  const s1 = ledger.settleCreditReceipt({
    reservationId: r1.reservation.reservationId,
    worldTitle: 'Echo Cave',
    provenance: 'generated',
  });
  assert.equal(s1.ok, true);
  assert.equal(s1.receipt.creditsSpent, 2);
  assert.equal(s1.receipt.xlnSpent, '2.000000');
  assert.equal(s1.wallet.xlnAvailable, '8.000000');
  assert.equal(s1.wallet.xlnSpent, '2.000000');
  assert.equal(s1.wallet.allowance.remainingTodayXLN, '3.000000');

  // Reserve 3 XLN for Cinema Grid render, then refund on failure
  const r2 = ledger.reserveCreditTokens({
    accountId: 'u1',
    action: 'cinema_render',
    credits: 3,
    enforceAllowance: true,
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.wallet.xlnAvailable, '5.000000');

  const ref = ledger.refundCreditReservation({
    reservationId: r2.reservation.reservationId,
    reason: 'local_gpu_timeout',
  });
  assert.equal(ref.ok, true);
  assert.equal(ref.refundedXLN, '3.000000');
  assert.equal(ref.wallet.xlnAvailable, '8.000000');
  assert.equal(ref.wallet.xlnReserved, '0.000000');

  // Exceeding daily allowance (only 3 left today, trying 4) is blocked
  const blocked = ledger.reserveCreditTokens({
    accountId: 'u1',
    action: 'cinema_render',
    credits: 4,
    enforceAllowance: true,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'daily_allowance_exceeded');

  // Verify hash chain integrity, then verify tamper detection
  assert.equal(ledger.verifyReceiptChain().valid, true);
  ledger.receipts[0].creditsSpent = 999;
  const tampered = ledger.verifyReceiptChain();
  assert.equal(tampered.valid, false);
  assert.equal(tampered.reason, 'receiptHash tamper detected');
});

test('/zeroshot/api/xln/* HTTP handler routes work end-to-end', () => {
  const ledger = new XlnCreditTokenLedger({ initialCredits: 20 });
  const w = handleXlnSmartChainApi('/zeroshot/api/xln/wallet', { accountId: 'mob-9' }, ledger);
  assert.equal(w.ok, true);
  assert.equal(w.wallet.parity, '1 Credit = 1.000000 XLNDEV');
  assert.equal(w.wallet.xlnAvailable, '20.000000');

  const allow = handleXlnSmartChainApi('/zeroshot/api/xln/allowance', {
    accountId: 'mob-9',
    enabled: true,
    dailyLimitCredits: 10,
  }, ledger);
  assert.equal(allow.ok, true);
  assert.equal(allow.wallet.allowance.dailyLimitXLN, '10.000000');

  const res = handleXlnSmartChainApi('/zeroshot/api/xln/reserve', {
    accountId: 'mob-9',
    action: 'world_generate',
    prompt: 'Floating greenhouse over a canyon',
    enforceAllowance: true,
  }, ledger);
  assert.equal(res.ok, true);
  assert.equal(res.reservation.xlnFormatted, '2.000000');

  const set = handleXlnSmartChainApi('/zeroshot/api/xln/settle', {
    reservationId: res.reservation.reservationId,
    worldTitle: 'Sky Greenhouse',
  }, ledger);
  assert.equal(set.ok, true);
  assert.equal(set.wallet.xlnAvailable, '18.000000');

  const ver = handleXlnSmartChainApi('/zeroshot/api/xln/verify', {}, ledger);
  assert.equal(ver.ok, true);
  assert.equal(ver.verification.valid, true);
  assert.equal(ver.verification.receiptCount, 1);
});

test('anchorWorldGeneration automatically anchors generated worlds to XLN receipts and refunds failures', async () => {
  const ledger = new XlnCreditTokenLedger({ initialCredits: 20 });
  const mockIr = {
    schemaVersion: 'sentinel-ir/v1',
    title: 'Anchored Reef',
    summary: 'World anchored to Medallion XLN receipt',
    domain: 'game',
    entities: [{ id: 'player', kind: 'actor', label: 'Diver', shape: 'box', position: [0, 0, 0], size: [1, 1, 1], color: '#38bdf8' }],
    resources: [{ id: 'pearls', label: 'Pearls', unit: 'pts', initial: 0, min: 0, max: 5 }],
    controls: [{ id: 'dive', key: 'Space', label: 'Dive' }],
    rules: [],
    dependencies: [],
    winConditions: [{ resource: 'pearls', op: '>=', value: 1 }],
    lossConditions: [],
    accessibility: { ariaSummary: 'Anchored Reef', reducedMotionSafe: true },
  };
  const gen = await anchorWorldGeneration({
    accountId: 'anchored-creator-1',
    prompt: 'Build an underwater reef world',
    ledger,
    runGeneration: async () => ({
      ok: true,
      provenance: 'generated',
      validation: { valid: true, isClarification: false, errors: [] },
      ir: mockIr,
    }),
  });
  assert.equal(gen.ok, true);
  assert.equal(gen.xlnProvenance.receipt.worldTitle, 'Anchored Reef');
  assert.equal(gen.xlnProvenance.receipt.xlnSpent, '2.000000');
  assert.equal(gen.xlnProvenance.receipt.outcomeHash, sha256Hex(mockIr));
  assert.equal(gen.xlnProvenance.wallet.xlnAvailable, '18.000000');

  const failed = await anchorWorldGeneration({
    accountId: 'anchored-creator-1',
    prompt: 'Failing prompt',
    ledger,
    runGeneration: async () => ({ ok: false, error: 'local_gpu_timeout' }),
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.xlnProvenance.refunded, true);
  assert.equal(failed.xlnProvenance.wallet.xlnAvailable, '18.000000');
});
