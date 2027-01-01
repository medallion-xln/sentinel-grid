/**
 * Medallion XLN Smart Chain — Mobile Browser API Handler (`/zeroshot/api/xln/*`)
 * ==============================================================================
 * Exposes 1:1 Credit === XLNDEV token accounting, zero-extension Passkey/Ed25519
 * identity binding, one-tap mobile daily allowance, and hash-chained receipts.
 */

import { defaultXlnLedger, DEFAULT_ACTION_COSTS_CREDITS, sha256Hex } from './credit-token-ledger.mjs';
import { defaultExperienceNftVault } from './experience-nft-minter.mjs';

export function handleXlnSmartChainApi(pathname, payload = {}, ledger = defaultXlnLedger, nftVault = defaultExperienceNftVault) {
  try {
    const accountId = String(payload.accountId || 'local-mobile-user');

    if (pathname === '/zeroshot/api/xln/wallet') {
      return {
        ok: true,
        actionCostsCredits: DEFAULT_ACTION_COSTS_CREDITS,
        wallet: ledger.getWalletSnapshot(accountId),
        chainIntegrity: ledger.verifyReceiptChain(),
      };
    }

    if (pathname === '/zeroshot/api/xln/challenge') {
      const challenge = ledger.beginIdentityChallenge({
        accountId,
        publicKey: payload.publicKey,
        scheme: payload.scheme || 'ed25519',
        mode: payload.mode || 'link',
      });
      return { ok: true, challenge };
    }

    if (pathname === '/zeroshot/api/xln/bind') {
      return ledger.completeIdentityChallenge({
        challengeId: payload.challengeId,
        signature: payload.signature,
        credentialId: payload.credentialId || null,
      });
    }

    if (pathname === '/zeroshot/api/xln/allowance') {
      return ledger.setDailyAllowance({
        accountId,
        enabled: payload.enabled !== false,
        dailyLimitCredits: payload.dailyLimitCredits ?? 20,
      });
    }

    if (pathname === '/zeroshot/api/xln/reserve') {
      return ledger.reserveCreditTokens({
        accountId,
        action: payload.action || 'world_generate',
        credits: payload.credits,
        promptHash: payload.promptHash || (payload.prompt ? sha256Hex(payload.prompt) : ''),
        enforceAllowance: Boolean(payload.enforceAllowance),
      });
    }

    if (pathname === '/zeroshot/api/xln/settle') {
      return ledger.settleCreditReceipt({
        reservationId: payload.reservationId,
        outcomeHash: payload.outcomeHash || '',
        worldTitle: payload.worldTitle || '',
        provenance: payload.provenance || 'generated',
        actualCredits: payload.actualCredits ?? null,
      });
    }

    if (pathname === '/zeroshot/api/xln/refund') {
      return ledger.refundCreditReservation({
        reservationId: payload.reservationId,
        reason: payload.reason || 'generation_failed',
      });
    }

    if (pathname === '/zeroshot/api/xln/faucet') {
      return ledger.faucetDevCredits({
        accountId,
        credits: payload.credits ?? 20,
      });
    }

    if (pathname === '/zeroshot/api/xln/verify') {
      return {
        ok: true,
        verification: ledger.verifyReceiptChain(),
      };
    }

    if (pathname === '/zeroshot/api/xln/nft/mint') {
      return nftVault.mintExperienceNft({
        accountId,
        title: payload.title,
        prompt: payload.prompt,
        ir: payload.ir || null,
        previewPngBase64: payload.previewPngBase64 || null,
        runtime: payload.runtime || 'showcase',
        llmEngine: payload.llmEngine || '',
        groundingScore: payload.groundingScore ?? null,
        includePromptPublic: payload.includePromptPublic === true,
        cookie: payload.cookie || '',
        ledger,
      });
    }

    if (pathname === '/zeroshot/api/xln/nft/list') {
      return {
        ok: true,
        accountId,
        nfts: nftVault.listNfts(payload.all ? null : accountId),
      };
    }

    if (pathname === '/zeroshot/api/xln/nft/get') {
      const nft = nftVault.getNft(payload.tokenId);
      return nft ? { ok: true, nft } : { ok: false, error: `Unknown Experience NFT: ${payload.tokenId}` };
    }

    if (pathname === '/zeroshot/api/xln/nft/verify') {
      return nftVault.verifyNft(payload.tokenId);
    }

    return { ok: false, error: `Unknown XLN Smart Chain route: ${pathname}` };
  } catch (err) {
    return { ok: false, error: err?.message || 'XLN Smart Chain request failed' };
  }
}

/**
 * Anchors a generated Zero-Shot world to a 1:1 Credit === XLNDEV receipt
 * (atomically reserving 2 XLNDEV and either settling a hash-chained receipt
 * or refunding 100% on failure/clarification).
 */
export async function anchorWorldGeneration({
  accountId = 'local-mobile-user',
  prompt = '',
  credits = 2,
  runGeneration,
  ledger = defaultXlnLedger,
}) {
  const promptHash = sha256Hex(String(prompt || ''));
  const reservation = ledger.reserveCreditTokens({
    accountId: String(accountId || 'local-mobile-user'),
    action: 'world_generate',
    credits,
    promptHash,
    enforceAllowance: false,
  });
  const resObj = await runGeneration();
  let xlnProvenance = null;
  if (reservation.ok) {
    if (resObj?.ok && resObj.ir && !resObj.validation?.isClarification) {
      const settled = ledger.settleCreditReceipt({
        reservationId: reservation.reservation.reservationId,
        outcomeHash: sha256Hex(resObj.ir),
        worldTitle: resObj.ir.title || 'Untitled World',
        provenance: resObj.provenance || 'generated',
      });
      xlnProvenance = { receipt: settled.receipt, wallet: settled.wallet };
    } else {
      const refunded = ledger.refundCreditReservation({
        reservationId: reservation.reservation.reservationId,
        reason: resObj?.error || 'clarification_or_rejected',
      });
      xlnProvenance = { refunded: true, ...refunded };
    }
  }
  return { ...resObj, xlnProvenance };
}
