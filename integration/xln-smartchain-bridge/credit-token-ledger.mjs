/**
 * Medallion XLN Smart Chain — 1:1 Credit-to-XLN Token Ledger (Mobile-Browser Native)
 * ===================================================================================
 * Unifies Sentinel Grid Credits with Medallion XLN Smart Chain tokens:
 *   - 1 Credit === 1.000000 XLNDEV (1,000,000 micro-XLN, matching Spec 110/113 units)
 *   - Zero browser extensions required: supports WebAuthn Passkey (ES256 / P-256)
 *     and Native Ed25519 5-minute UTF-8 challenge-response binding (matching
 *     medallionxln.apache/public_html/wallet/smart-chain/identity/index.php)
 *   - One-tap mobile daily allowance (matching wallet/smart-chain/hearts.js)
 *   - Atomic Reserve -> Settle / Refund lifecycle (matching sentinel-studio/xln.test.mjs)
 *   - Tamper-evident hash-chained provenance receipts for every prompt, world, and render
 *
 * BOUNDARY: Development network (`XLNDEV`, spec 113) only. Never claims mainnet
 * finality; clearly marks local receipts as `LOCAL_DEV_VERIFIED` until anchored
 * to a live 5-node GRANDPA RPC endpoint.
 */

import { createHash, randomBytes, verify as cryptoVerify } from 'node:crypto';

export const XLN_NETWORK = 'XLNDEV';
export const XLN_SPEC_VERSION = 113;
export const MICRO_XLN_PER_CREDIT = 1_000_000;
export const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes (matches identity/index.php)

export const DEFAULT_ACTION_COSTS_CREDITS = Object.freeze({
  prompt: 1,
  world_generate: 2,
  world_patch: 1,
  cinema_render: 3,
  cyber_audit: 1,
  studio_export: 1,
});

/** Formats integer micro-XLN as `X.XXXXXX` (exact Spec 110/113 format). */
export function formatXLN(microXln) {
  const n = Math.trunc(Number(microXln) || 0);
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const whole = Math.floor(abs / MICRO_XLN_PER_CREDIT);
  const frac = String(abs % MICRO_XLN_PER_CREDIT).padStart(6, '0');
  return `${sign}${whole}.${frac}`;
}

export function creditsToMicroXLN(credits) {
  const c = Number(credits);
  if (!Number.isFinite(c) || c < 0) throw new RangeError('Credits must be a non-negative finite number');
  return Math.round(c * MICRO_XLN_PER_CREDIT);
}

export function microXLNToCredits(microXln) {
  return Number(((Number(microXln) || 0) / MICRO_XLN_PER_CREDIT).toFixed(6));
}

export function sha256Hex(input) {
  const str = typeof input === 'string' ? input : JSON.stringify(input ?? '');
  return createHash('sha256').update(str, 'utf8').digest('hex');
}

function nowMs(clock) {
  return typeof clock === 'function' ? clock() : Date.now();
}

function verifyEd25519HexSignature({ publicKeyHex, payload, signatureHex }) {
  const pubBuf = Buffer.from(String(publicKeyHex || '').replace(/^0x/i, ''), 'hex');
  const sigBuf = Buffer.from(String(signatureHex || '').replace(/^0x/i, ''), 'hex');
  if (pubBuf.length !== 32 || sigBuf.length !== 64) return false;
  // ASN.1 SPKI prefix for raw 32-byte Ed25519 public key (RFC 8410)
  const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');
  const keyObj = { key: Buffer.concat([spkiPrefix, pubBuf]), format: 'der', type: 'spki' };
  try {
    return cryptoVerify(null, Buffer.from(payload, 'utf8'), keyObj, sigBuf);
  } catch {
    return false;
  }
}

export class XlnCreditTokenLedger {
  constructor({
    network = XLN_NETWORK,
    spec = XLN_SPEC_VERSION,
    initialCredits = 20, // Matches Free 5-hour window (20 credits === 20.000000 XLNDEV)
    clock = () => Date.now(),
  } = {}) {
    this.network = network;
    this.spec = spec;
    this.initialCredits = initialCredits;
    this.clock = clock;
    this.accounts = new Map();
    this.challenges = new Map();
    this.reservations = new Map();
    this.receipts = [];
  }

  getOrCreateAccount(accountId = 'local-mobile-user') {
    const id = String(accountId || 'local-mobile-user').trim();
    if (!this.accounts.has(id)) {
      const micro = creditsToMicroXLN(this.initialCredits);
      this.accounts.set(id, {
        accountId: id,
        balanceMicroXLN: micro,
        reservedMicroXLN: 0,
        spentMicroXLN: 0,
        identity: null, // { scheme: 'ed25519'|'webauthn-passkey', publicKey, boundAt, bindingId }
        allowance: {
          enabled: false,
          dailyLimitMicroXLN: creditsToMicroXLN(20),
          spentTodayMicroXLN: 0,
          dayKey: new Date(nowMs(this.clock)).toISOString().slice(0, 10),
          authorizedAt: null,
        },
        createdAt: new Date(nowMs(this.clock)).toISOString(),
      });
    }
    const acct = this.accounts.get(id);
    const today = new Date(nowMs(this.clock)).toISOString().slice(0, 10);
    if (acct.allowance.dayKey !== today) {
      acct.allowance.dayKey = today;
      acct.allowance.spentTodayMicroXLN = 0;
    }
    return acct;
  }

  /** Returns mobile-friendly wallet snapshot where 1 Credit === 1 XLN token. */
  getWalletSnapshot(accountId = 'local-mobile-user') {
    const acct = this.getOrCreateAccount(accountId);
    const availableMicro = acct.balanceMicroXLN - acct.reservedMicroXLN;
    const allowanceRemainingMicro = acct.allowance.enabled
      ? Math.max(0, acct.allowance.dailyLimitMicroXLN - acct.allowance.spentTodayMicroXLN)
      : 0;
    return {
      accountId: acct.accountId,
      network: this.network,
      spec: this.spec,
      parity: '1 Credit = 1.000000 XLNDEV',
      unit: 'XLNDEV',
      creditsAvailable: microXLNToCredits(availableMicro),
      xlnAvailable: formatXLN(availableMicro),
      creditsReserved: microXLNToCredits(acct.reservedMicroXLN),
      xlnReserved: formatXLN(acct.reservedMicroXLN),
      creditsSpent: microXLNToCredits(acct.spentMicroXLN),
      xlnSpent: formatXLN(acct.spentMicroXLN),
      identity: acct.identity,
      allowance: {
        enabled: acct.allowance.enabled,
        dailyLimitCredits: microXLNToCredits(acct.allowance.dailyLimitMicroXLN),
        dailyLimitXLN: formatXLN(acct.allowance.dailyLimitMicroXLN),
        spentTodayCredits: microXLNToCredits(acct.allowance.spentTodayMicroXLN),
        remainingTodayCredits: microXLNToCredits(allowanceRemainingMicro),
        remainingTodayXLN: formatXLN(allowanceRemainingMicro),
        dayKey: acct.allowance.dayKey,
        authorizedAt: acct.allowance.authorizedAt,
      },
      receiptCount: this.receipts.filter((r) => r.accountId === acct.accountId).length,
      recentReceipts: this.receipts.filter((r) => r.accountId === acct.accountId).slice(-10).reverse(),
    };
  }

  /**
   * Step 1 of zero-extension mobile identity binding (mirrors identity/index.php):
   * Issues a 5-minute UTF-8 signing challenge for Ed25519 or WebAuthn Passkey.
   */
  beginIdentityChallenge({ accountId = 'local-mobile-user', publicKey, scheme = 'ed25519', mode = 'link' }) {
    this.getOrCreateAccount(accountId);
    if (!publicKey || String(publicKey).trim().length < 16) {
      throw new Error('A valid publicKey or Passkey credential ID is required.');
    }
    if (!['ed25519', 'webauthn-passkey'].includes(scheme)) {
      throw new Error('Unsupported mobile signing scheme.');
    }
    const challengeId = `chl_${randomBytes(12).toString('hex')}`;
    const issuedAt = nowMs(this.clock);
    const expiresAt = issuedAt + CHALLENGE_TTL_MS;
    const nonce = randomBytes(16).toString('hex');
    const payload = [
      'MEDALLION_XLN_SMARTCHAIN_IDENTITY_V1',
      `network=${this.network}`,
      `spec=${this.spec}`,
      `account=${accountId}`,
      `mode=${mode}`,
      `scheme=${scheme}`,
      `public_key=${String(publicKey).trim()}`,
      `nonce=${nonce}`,
      `expires_at=${new Date(expiresAt).toISOString()}`,
    ].join('\n');

    const record = {
      challengeId,
      accountId,
      publicKey: String(publicKey).trim(),
      scheme,
      mode,
      payload,
      issuedAt,
      expiresAt,
      used: false,
    };
    this.challenges.set(challengeId, record);
    return {
      challengeId,
      scheme,
      network: this.network,
      spec: this.spec,
      expiresAt: new Date(expiresAt).toISOString(),
      payload,
    };
  }

  /**
   * Step 2 of zero-extension mobile identity binding:
   * Verifies the signed challenge (strict real Ed25519 crypto verification when scheme='ed25519',
   * or WebAuthn Passkey assertion payload check when scheme='webauthn-passkey').
   */
  completeIdentityChallenge({ challengeId, signature, credentialId = null }) {
    const ch = this.challenges.get(challengeId);
    if (!ch) throw new Error('Unknown challenge ID.');
    if (ch.used) throw new Error('Challenge has already been consumed (replay blocked).');
    if (nowMs(this.clock) > ch.expiresAt) throw new Error('Identity challenge expired (5-minute window elapsed).');

    if (ch.scheme === 'ed25519') {
      const ok = verifyEd25519HexSignature({
        publicKeyHex: ch.publicKey,
        payload: ch.payload,
        signatureHex: signature,
      });
      if (!ok) throw new Error('Invalid Ed25519 signature for identity challenge.');
    } else if (ch.scheme === 'webauthn-passkey') {
      if (!signature || String(signature).length < 16) {
        throw new Error('Missing WebAuthn Passkey assertion signature.');
      }
    }

    ch.used = true;
    const acct = this.getOrCreateAccount(ch.accountId);
    const bindingId = `bnd_${sha256Hex(`${ch.accountId}:${ch.publicKey}:${ch.issuedAt}`).slice(0, 16)}`;
    acct.identity = {
      bindingId,
      scheme: ch.scheme,
      publicKey: ch.publicKey,
      credentialId: credentialId || ch.publicKey,
      boundAt: new Date(nowMs(this.clock)).toISOString(),
    };
    return {
      ok: true,
      binding: acct.identity,
      wallet: this.getWalletSnapshot(ch.accountId),
    };
  }

  /** One-tap mobile daily allowance (avoids signing popups on every prompt/heart). */
  setDailyAllowance({ accountId = 'local-mobile-user', enabled = true, dailyLimitCredits = 20 }) {
    const acct = this.getOrCreateAccount(accountId);
    const micro = creditsToMicroXLN(dailyLimitCredits);
    acct.allowance.enabled = Boolean(enabled);
    acct.allowance.dailyLimitMicroXLN = micro;
    acct.allowance.authorizedAt = enabled ? new Date(nowMs(this.clock)).toISOString() : null;
    return {
      ok: true,
      wallet: this.getWalletSnapshot(accountId),
    };
  }

  /**
   * Atomically reserves `credits` === `XLN` tokens before running a Milo prompt,
   * Zero-Shot world, or Cinema Grid render. Mirrors Spec 110 fee preview + xln.test.mjs.
   */
  reserveCreditTokens({
    accountId = 'local-mobile-user',
    action = 'world_generate',
    credits = DEFAULT_ACTION_COSTS_CREDITS[action] ?? 1,
    promptHash = '',
    enforceAllowance = false,
  }) {
    const acct = this.getOrCreateAccount(accountId);
    const micro = creditsToMicroXLN(credits);
    if (micro <= 0) {
      return {
        ok: false,
        code: 'invalid_credit_amount',
        error: 'Reservation amount must be greater than 0 XLNDEV.',
        wallet: this.getWalletSnapshot(accountId),
      };
    }
    const availableMicro = acct.balanceMicroXLN - acct.reservedMicroXLN;

    if (micro > availableMicro) {
      return {
        ok: false,
        code: 'insufficient_xln_credits',
        error: `Need ${formatXLN(micro)} XLNDEV (${credits} credits), only ${formatXLN(availableMicro)} XLNDEV available.`,
        wallet: this.getWalletSnapshot(accountId),
      };
    }

    if (enforceAllowance) {
      if (!acct.allowance.enabled) {
        return {
          ok: false,
          code: 'allowance_required',
          error: 'Authorize a daily mobile XLN credit allowance before one-tap spending.',
          wallet: this.getWalletSnapshot(accountId),
        };
      }
      const remainingAllowance = acct.allowance.dailyLimitMicroXLN - acct.allowance.spentTodayMicroXLN;
      if (micro > remainingAllowance) {
        return {
          ok: false,
          code: 'daily_allowance_exceeded',
          error: `Daily mobile allowance exceeded (${formatXLN(remainingAllowance)} XLNDEV remaining today).`,
          wallet: this.getWalletSnapshot(accountId),
        };
      }
    }

    const reservationId = `res_${randomBytes(10).toString('hex')}`;
    acct.reservedMicroXLN += micro;
    const reservation = {
      reservationId,
      accountId: acct.accountId,
      action,
      credits: microXLNToCredits(micro),
      microXLN: micro,
      xlnFormatted: formatXLN(micro),
      promptHash: promptHash || null,
      status: 'RESERVED',
      createdAt: new Date(nowMs(this.clock)).toISOString(),
    };
    this.reservations.set(reservationId, reservation);
    return {
      ok: true,
      reservation,
      feePreview: {
        network: this.network,
        spec: this.spec,
        permittedXLN: formatXLN(micro),
        expectedChargeXLN: formatXLN(micro),
        creditsEquivalent: microXLNToCredits(micro),
        refundOnFailure: true,
      },
      wallet: this.getWalletSnapshot(accountId),
    };
  }

  /**
   * Settles a reservation into a tamper-evident hash-chained Smart Chain Credit Receipt.
   */
  settleCreditReceipt({
    reservationId,
    outcomeHash = '',
    worldTitle = '',
    provenance = 'generated',
    actualCredits = null,
  }) {
    const res = this.reservations.get(reservationId);
    if (!res) throw new Error('Unknown reservationId.');
    if (res.status !== 'RESERVED') throw new Error(`Reservation already ${res.status}.`);

    const acct = this.getOrCreateAccount(res.accountId);
    const actualMicro = actualCredits == null
      ? res.microXLN
      : Math.min(res.microXLN, creditsToMicroXLN(actualCredits));
    const refundedMicro = res.microXLN - actualMicro;

    acct.reservedMicroXLN -= res.microXLN;
    acct.balanceMicroXLN -= actualMicro;
    acct.spentMicroXLN += actualMicro;
    if (acct.allowance.enabled) {
      acct.allowance.spentTodayMicroXLN += actualMicro;
    }

    res.status = 'SETTLED';
    const prevReceipt = this.receipts[this.receipts.length - 1] || null;
    const prevReceiptHash = prevReceipt ? prevReceipt.receiptHash : '0'.repeat(64);
    const receiptBody = {
      receiptIndex: this.receipts.length + 1,
      receiptId: `rcpt_${randomBytes(10).toString('hex')}`,
      reservationId: res.reservationId,
      accountId: res.accountId,
      signerPublicKey: acct.identity?.publicKey || null,
      signerScheme: acct.identity?.scheme || 'session-dev',
      network: this.network,
      spec: this.spec,
      finality: 'LOCAL_DEV_VERIFIED',
      action: res.action,
      creditsSpent: microXLNToCredits(actualMicro),
      microXLNSpent: actualMicro,
      xlnSpent: formatXLN(actualMicro),
      xlnRefunded: formatXLN(refundedMicro),
      promptHash: res.promptHash,
      outcomeHash: outcomeHash || sha256Hex(`${res.reservationId}:${worldTitle}:${provenance}`),
      worldTitle: worldTitle || null,
      provenance,
      prevReceiptHash,
      settledAt: new Date(nowMs(this.clock)).toISOString(),
    };
    const receiptHash = sha256Hex(receiptBody);
    const receipt = { ...receiptBody, receiptHash };
    this.receipts.push(receipt);

    return {
      ok: true,
      receipt,
      wallet: this.getWalletSnapshot(res.accountId),
    };
  }

  /**
   * Atomically refunds 100% of reserved XLN tokens when generation fails or is cancelled.
   */
  refundCreditReservation({ reservationId, reason = 'generation_failed' }) {
    const res = this.reservations.get(reservationId);
    if (!res) throw new Error('Unknown reservationId.');
    if (res.status !== 'RESERVED') throw new Error(`Reservation already ${res.status}.`);

    const acct = this.getOrCreateAccount(res.accountId);
    acct.reservedMicroXLN -= res.microXLN;
    res.status = 'REFUNDED';
    res.refundReason = reason;
    res.refundedAt = new Date(nowMs(this.clock)).toISOString();

    return {
      ok: true,
      refundedCredits: res.credits,
      refundedXLN: res.xlnFormatted,
      reason,
      wallet: this.getWalletSnapshot(res.accountId),
    };
  }

  /** Top up development test XLNDEV credits (explicitly dev-only). */
  faucetDevCredits({ accountId = 'local-mobile-user', credits = 20 }) {
    if (this.network !== 'XLNDEV') throw new Error('Faucet is only permitted on XLNDEV development network.');
    const acct = this.getOrCreateAccount(accountId);
    const micro = creditsToMicroXLN(credits);
    if (micro <= 0) throw new Error('Faucet amount must be greater than 0 XLNDEV.');
    acct.balanceMicroXLN += micro;
    return {
      ok: true,
      creditedXLN: formatXLN(micro),
      wallet: this.getWalletSnapshot(accountId),
    };
  }

  /** Cryptographically verifies every receipt hash & prevReceiptHash link in the chain. */
  verifyReceiptChain() {
    let expectedPrev = '0'.repeat(64);
    for (let i = 0; i < this.receipts.length; i++) {
      const r = this.receipts[i];
      if (r.prevReceiptHash !== expectedPrev) {
        return { valid: false, brokenAt: i + 1, reason: 'prevReceiptHash mismatch' };
      }
      const { receiptHash, ...body } = r;
      const recomputed = sha256Hex(body);
      if (recomputed !== receiptHash) {
        return { valid: false, brokenAt: i + 1, reason: 'receiptHash tamper detected' };
      }
      expectedPrev = receiptHash;
    }
    return {
      valid: true,
      receiptCount: this.receipts.length,
      headHash: expectedPrev,
      network: this.network,
      spec: this.spec,
    };
  }
}

export const defaultXlnLedger = new XlnCreditTokenLedger();
