import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { XlnCreditTokenLedger } from './credit-token-ledger.mjs';
import { ExperienceNftVault } from './experience-nft-minter.mjs';

test('Edge 1 (Easy): Fractional micro-unit precision with zero floating-point drift', () => {
  const ledger = new XlnCreditTokenLedger();
  const acc = 'edge-frac-1';
  for (let i = 0; i < 10; i++) {
    const r = ledger.reserveCreditTokens({ accountId: acc, action: 'micro', credits: 0.123456 });
    assert.equal(r.ok, true);
    const s = ledger.settleCreditReceipt({ reservationId: r.reservation.reservationId, worldTitle: `Micro ${i}` });
    assert.equal(s.ok, true);
  }
  const snap = ledger.getWalletSnapshot(acc);
  // 20.000000 - 1.234560 = 18.765440 exact
  assert.equal(snap.xlnSpent, '1.234560');
  assert.equal(snap.xlnAvailable, '18.765440');
  assert.equal(ledger.verifyReceiptChain().valid, true);
});

test('Edge 2 (Easy): Exact balance drain to 0.000000 blocks next spend without going negative', () => {
  const ledger = new XlnCreditTokenLedger();
  const acc = 'edge-drain-2';
  const r = ledger.reserveCreditTokens({ accountId: acc, action: 'bulk', credits: 20 });
  assert.equal(r.ok, true);
  ledger.settleCreditReceipt({ reservationId: r.reservation.reservationId, worldTitle: 'Drain All' });
  assert.equal(ledger.getWalletSnapshot(acc).xlnAvailable, '0.000000');

  const fail = ledger.reserveCreditTokens({ accountId: acc, action: 'prompt', credits: 1 });
  assert.equal(fail.ok, false);
  assert.equal(ledger.getWalletSnapshot(acc).xlnAvailable, '0.000000');
});

test('Edge 3 (Medium): Double-settle & refund-after-settle replay attacks are strictly blocked', () => {
  const ledger = new XlnCreditTokenLedger();
  const acc = 'edge-replay-3';
  const r = ledger.reserveCreditTokens({ accountId: acc, action: 'world_generate', credits: 2 });
  const id = r.reservation.reservationId;

  const s1 = ledger.settleCreditReceipt({ reservationId: id, worldTitle: 'First Settle' });
  assert.equal(s1.ok, true);
  const balAfterSettle = ledger.getWalletSnapshot(acc).creditsAvailable;

  assert.throws(
    () => ledger.settleCreditReceipt({ reservationId: id, worldTitle: 'Double Settle Attack' }),
    /already SETTLED/i,
  );

  assert.throws(
    () => ledger.refundCreditReservation({ reservationId: id, reason: 'post_settle_refund_attack' }),
    /already SETTLED/i,
  );
  assert.equal(ledger.getWalletSnapshot(acc).creditsAvailable, balAfterSettle);
});

test('Edge 4 (Medium): Negative, NaN, Infinity, and string-injection credit values rejected safely', () => {
  const ledger = new XlnCreditTokenLedger();
  const acc = 'edge-badnum-4';
  const before = ledger.getWalletSnapshot(acc).xlnAvailable;

  for (const bad of [-50, -0.000001, 0, NaN, Infinity, -Infinity, '100; DROP TABLE']) {
    let failed = false;
    try {
      const r = ledger.reserveCreditTokens({ accountId: acc, action: 'attack', credits: bad });
      if (!r.ok) failed = true;
    } catch {
      failed = true;
    }
    assert.equal(failed, true, `reserve should reject ${String(bad)}`);
  }

  for (const bad of [-10, 0, NaN, Infinity]) {
    let failed = false;
    try {
      const f = ledger.faucetDevCredits({ accountId: acc, credits: bad });
      if (!f.ok) failed = true;
    } catch {
      failed = true;
    }
    assert.equal(failed, true, `faucet should reject ${String(bad)}`);
  }
  assert.equal(ledger.getWalletSnapshot(acc).xlnAvailable, before);
});

test('Edge 5 (Medium): Daily allowance cap enforced accurately even with spare wallet balance', () => {
  const ledger = new XlnCreditTokenLedger();
  const acc = 'edge-allow-5';
  ledger.setDailyAllowance({ accountId: acc, enabled: true, dailyLimitCredits: 5 });

  const r1 = ledger.reserveCreditTokens({ accountId: acc, action: 'cinema_render', credits: 3, enforceAllowance: true });
  assert.equal(r1.ok, true);
  ledger.settleCreditReceipt({ reservationId: r1.reservation.reservationId, worldTitle: 'Clip 1' });

  const r2 = ledger.reserveCreditTokens({ accountId: acc, action: 'world_generate', credits: 2, enforceAllowance: true });
  assert.equal(r2.ok, true);
  ledger.settleCreditReceipt({ reservationId: r2.reservation.reservationId, worldTitle: 'World 2' });

  // 6th XLN must be blocked by daily allowance even though 15 XLN remain in wallet
  const r3 = ledger.reserveCreditTokens({ accountId: acc, action: 'prompt', credits: 1, enforceAllowance: true });
  assert.equal(r3.ok, false);
  assert.equal(ledger.getWalletSnapshot(acc).creditsAvailable, 15);
});

test('Edge 6 (Hard): 100 concurrent NFT mints on a 20 XLN wallet allow at most 20 with intact chains', async () => {
  const ledger = new XlnCreditTokenLedger();
  const vault = new ExperienceNftVault();
  const acc = 'edge-race-6';

  const results = await Promise.all(
    Array.from({ length: 100 }, (_, i) =>
      vault.mintExperienceNft({
        accountId: acc,
        prompt: `Concurrent world #${i}`,
        ledger,
      }),
    ),
  );

  const succeeded = results.filter((r) => r.ok);
  const failed = results.filter((r) => !r.ok);
  assert.equal(succeeded.length, 20);
  assert.equal(failed.length, 80);
  assert.equal(ledger.getWalletSnapshot(acc).xlnAvailable, '0.000000');
  assert.equal(ledger.getWalletSnapshot(acc).xlnReserved, '0.000000');
  assert.equal(ledger.verifyReceiptChain().valid, true);
  for (const s of succeeded) {
    assert.equal(vault.verifyNft(s.nft.tokenId).valid, true);
  }
});

test('Edge 7 (Hard): Forged Ed25519 signature, challenge replay, and expired challenge blocked', () => {
  const ledger = new XlnCreditTokenLedger();
  const acc = 'edge-crypto-7';
  const kpGood = generateKeyPairSync('ed25519');
  const kpEvil = generateKeyPairSync('ed25519');
  const spkiDer = kpGood.publicKey.export({ type: 'spki', format: 'der' });
  const pubPem = spkiDer.subarray(spkiDer.length - 32).toString('hex');

  // (a) Forged signature from wrong private key
  const ch1 = ledger.beginIdentityChallenge({ accountId: acc, publicKey: pubPem, scheme: 'ed25519' });
  const badSig = sign(null, Buffer.from(ch1.payload, 'utf8'), kpEvil.privateKey).toString('hex');
  assert.throws(
    () => ledger.completeIdentityChallenge({ challengeId: ch1.challengeId, signature: badSig }),
    /Invalid Ed25519 signature/i,
  );

  // (b) Valid signature succeeds once, then replay must fail
  const goodSig = sign(null, Buffer.from(ch1.payload, 'utf8'), kpGood.privateKey).toString('hex');
  const bound = ledger.completeIdentityChallenge({ challengeId: ch1.challengeId, signature: goodSig });
  assert.equal(bound.ok, true);
  assert.throws(
    () => ledger.completeIdentityChallenge({ challengeId: ch1.challengeId, signature: goodSig }),
    /already used|Unknown|consumed/i,
  );

  // (c) Expired challenge (> 5 min) must fail
  const ch2 = ledger.beginIdentityChallenge({ accountId: acc, publicKey: pubPem, scheme: 'ed25519' });
  const rec = ledger.challenges.get(ch2.challengeId);
  rec.expiresAt = Date.now() - 1000;
  const sig2 = sign(null, Buffer.from(ch2.payload, 'utf8'), kpGood.privateKey).toString('hex');
  assert.throws(
    () => ledger.completeIdentityChallenge({ challengeId: ch2.challengeId, signature: sig2 }),
    /expired/i,
  );
});

test('Edge 8 (Hard): Prototype pollution keys (__proto__, constructor, toString) stay isolated', async () => {
  const ledger = new XlnCreditTokenLedger();
  const vault = new ExperienceNftVault();
  for (const evilId of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    const res = await vault.mintExperienceNft({
      accountId: evilId,
      prompt: `Safety test for ${evilId}`,
      ledger,
    });
    assert.equal(res.ok, true);
    assert.equal(res.wallet.creditsAvailable, 19);
    assert.equal(Object.prototype.hasOwnProperty.call({}, 'creditsAvailable'), false);
  }
  // Ensure fresh unrelated account still starts at 20
  assert.equal(ledger.getWalletSnapshot('clean-user').creditsAvailable, 20);
});

test('Edge 9 (Unforeseen): Mid-chain receipt tamper & nested NFT IR coordinate tamper detected', async () => {
  const ledger = new XlnCreditTokenLedger();
  const vault = new ExperienceNftVault();
  const minted = [];
  for (let i = 0; i < 5; i++) {
    const m = await vault.mintExperienceNft({
      accountId: 'edge-tamper-9',
      prompt: `Chain world #${i}`,
      ir: { title: `W${i}`, entities: [{ id: 'e1', position: [i, 0, 0] }] },
      ledger,
    });
    assert.equal(m.ok, true);
    minted.push(m.nft);
  }
  assert.equal(ledger.verifyReceiptChain().valid, true);

  // Tamper #1: Nested coordinate inside NFT #3's IR
  minted[2].vault.ir.entities[0].position[0] = 999;
  const vIr = vault.verifyNft(minted[2].tokenId);
  assert.equal(vIr.valid, false);
  assert.equal(vIr.checks.irMatches, false);

  // Tamper #2: Break prevTokenHash on NFT #4
  minted[3].prevTokenHash = 'f'.repeat(64);
  const vLink = vault.verifyNft(minted[3].tokenId);
  assert.equal(vLink.valid, false);
  assert.equal(vLink.checks.chainLinkMatches, false);

  // Tamper #3: Alter receipt #3 creditsSpent inside ledger
  ledger.receipts[2].creditsSpent = 9999;
  const vChain = ledger.verifyReceiptChain();
  assert.equal(vChain.valid, false);
  assert.equal(vChain.brokenAt, 3);
});

test('Edge 10 (Unforeseen): Hostile Unicode/XSS, unreachable bridge, and circular IR auto-refund', async () => {
  const ledger = new XlnCreditTokenLedger();
  const vault = new ExperienceNftVault();
  const acc = 'edge-hostile-10';

  // (a) Hostile Unicode + null bytes + XSS + unreachable Medallion bridge -> still anchors cleanly
  const hostile = await vault.mintExperienceNft({
    accountId: acc,
    prompt: '<script>alert("xss")</script>\0\u202E🚀 日本語テスト',
    cookie: 'PHPSESSID=fakeunreachable123',
    timelineOrigin: 'http://127.0.0.1:19991',
    ledger,
  });
  assert.equal(hostile.ok, true);
  assert.equal(vault.verifyNft(hostile.nft.tokenId).valid, true);
  const balAfterHostile = ledger.getWalletSnapshot(acc).creditsAvailable;

  // (b) Circular reference IR -> must NOT lose XLN (auto-refund or clean failure!)
  const circularIr = { title: 'Circular World' };
  circularIr.self = circularIr;
  let circOut;
  try {
    circOut = await vault.mintExperienceNft({
      accountId: acc,
      prompt: 'Circular IR test',
      ir: circularIr,
      ledger,
    });
  } catch (err) {
    circOut = { ok: false, error: err.message };
  }
  assert.equal(circOut.ok, false);
  assert.equal(ledger.getWalletSnapshot(acc).creditsAvailable, balAfterHostile);
  assert.equal(ledger.getWalletSnapshot(acc).xlnReserved, '0.000000');
});
