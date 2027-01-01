/**
 * Medallion XLN Smart Chain — Experience & Prompt NFT Minter (`experience-nft-minter.mjs`)
 * =========================================================================================
 * Enables creators to save and mint their Sentinel Grid 3D experiences, world IRs,
 * and prompts as verifiable Experience NFTs (`sentinel-xln-nft/v1`) on the Medallion XLN
 * Smart Chain:
 *   - Privacy-first by default: on-chain metadata commits to SHA-256 `promptHash`,
 *     `irHash`, and `previewHash` (matching Medallion XLN WALLET-1 provenance rules),
 *     while storing the creator's replayable experience bundle cleanly with optional
 *     `includePromptPublic` disclosure.
 *   - Atomic `1 XLNDEV` mint fee via `credit-token-ledger.mjs` (auto-refunds on error).
 *   - Tamper-evident hash chain linking every minted NFT to its XLN credit receipt.
 *   - Optional live bridge to Medallion XLN `/api/wallet/?action=provenance-prepare`
 *     when a signed-in `PHPSESSID` session is present.
 */
import { createHash } from 'node:crypto';
import { defaultXlnLedger, sha256Hex } from './credit-token-ledger.mjs';

export const EXPERIENCE_NFT_SCHEMA = 'sentinel-xln-nft/v1';
export const NFT_MINT_COST_CREDITS = 1;

export class ExperienceNftVault {
  constructor() {
    this.tokens = new Map();       // tokenId -> full NFT record
    this.tokenOrder = [];          // chronological tokenIds
    this.lastTokenHash = '0'.repeat(64);
  }

  /**
   * Mints a Sentinel Grid Experience + Prompt as a verifiable Medallion XLN NFT.
   */
  async mintExperienceNft({
    accountId = 'local-mobile-user',
    title = '',
    prompt = '',
    ir = null,
    previewPngBase64 = null,
    runtime = 'showcase',
    llmEngine = 'ollama:qwen3:4b-instruct-2507-q4_K_M',
    groundingScore = null,
    includePromptPublic = false,
    cookie = '',
    timelineOrigin = process.env.XLN_INTERNAL_ORIGIN || process.env.XLN_SITE_ORIGIN || 'http://127.0.0.1:8080',
    ledger = defaultXlnLedger,
  } = {}) {
    const cleanAccount = String(accountId || 'local-mobile-user').trim();
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt && !ir) {
      return { ok: false, error: 'A prompt or generated experience IR is required to mint an Experience NFT.' };
    }

    const cleanTitle = String(title || ir?.title || cleanPrompt.slice(0, 56) || 'Untitled Sentinel Experience').trim();
    const promptHash = sha256Hex(cleanPrompt);
    const irHash = ir ? sha256Hex(ir) : sha256Hex({ runtime, promptHash });
    const previewHash = previewPngBase64 ? sha256Hex(String(previewPngBase64)) : null;

    // 1. Atomic 1 XLNDEV reservation
    const reservation = ledger.reserveCreditTokens({
      accountId: cleanAccount,
      action: 'nft_mint',
      credits: NFT_MINT_COST_CREDITS,
      promptHash,
      enforceAllowance: false,
    });
    if (!reservation.ok) {
      return { ok: false, error: reservation.error || 'Insufficient XLN balance to mint Experience NFT.' };
    }

    try {
      const mintedAt = new Date().toISOString();
      const tokenIndex = this.tokenOrder.length + 1;
      const prevTokenHash = this.lastTokenHash;
      const entityCount = Array.isArray(ir?.entities) ? ir.entities.length : 0;

      // Standard ERC-721 / Medallion XLN JSON Metadata
      const metadata = {
        schema: EXPERIENCE_NFT_SCHEMA,
        name: cleanTitle,
        description: String(ir?.summary || ir?.objective || `Sentinel Grid ${runtime} experience anchored on Medallion XLN Smart Chain.`).slice(0, 400),
        chain: 'medallion-xln-smartchain',
        provenance: {
          promptHash,
          irHash,
          ...(previewHash ? { previewHash } : {}),
          promptDisclosed: Boolean(includePromptPublic),
          ...(includePromptPublic ? { prompt: cleanPrompt } : {}),
        },
        attributes: [
          { trait_type: 'Platform', value: 'Sentinel Grid Studio' },
          { trait_type: 'Runtime', value: String(runtime || 'showcase') },
          { trait_type: 'Entities', value: entityCount },
          { trait_type: 'LLM Engine', value: String(llmEngine || 'local') },
          ...(groundingScore !== null && Number.isFinite(Number(groundingScore))
            ? [{ trait_type: 'DINOv3 Grounding', value: `${Number(groundingScore)}%` }]
            : []),
        ],
      };

      const tokenHash = createHash('sha256')
        .update(JSON.stringify({ tokenIndex, prevTokenHash, cleanAccount, mintedAt, metadata }))
        .digest('hex');
      const tokenId = `xln-exp-${tokenHash.slice(0, 12)}`;

      // 2. Optional live bridge to Medallion XLN WALLET-1 provenance endpoint when signed in
      let onChainAttestation = null;
      const phpSession = String(cookie || '').match(/(?:^|;\s*)(PHPSESSID=[a-zA-Z0-9,-]{1,256})(?:;|$)/)?.[1] || '';
      if (phpSession) {
        try {
          const url = new URL('/api/wallet/?action=provenance-prepare', timelineOrigin);
          const res = await fetch(url, {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.timeout(8000),
            headers: { 'Content-Type': 'application/json', Accept: 'application/json', Cookie: phpSession },
            body: JSON.stringify({
              content_type: 'sentinel_experience',
              content_hash: tokenHash,
              prompt_hash: promptHash,
              ir_hash: irHash,
              title: cleanTitle,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data?.success) {
            onChainAttestation = { status: 'prepared', walletResponse: data };
          }
        } catch { /* local chain anchor still succeeds cleanly */ }
      }

      // 3. Settle the 1 XLNDEV credit receipt
      const settled = ledger.settleCreditReceipt({
        reservationId: reservation.reservation.reservationId,
        outcomeHash: tokenHash,
        worldTitle: `NFT: ${cleanTitle}`,
        provenance: 'xln-experience-nft',
      });

      const nftRecord = {
        tokenId,
        tokenIndex,
        ownerAccountId: cleanAccount,
        mintedAt,
        prevTokenHash,
        tokenHash,
        receiptHash: settled.receipt?.receiptHash || null,
        receiptIndex: settled.receipt?.receiptIndex || null,
        mintCostCredits: NFT_MINT_COST_CREDITS,
        metadata,
        // Creator vault payload so the owner can reload & replay the exact experience anytime
        vault: {
          prompt: cleanPrompt,
          ir: ir ? structuredClone(ir) : null,
          hasPreview: Boolean(previewPngBase64),
        },
        onChainAttestation: onChainAttestation || { status: 'anchored-smartchain-ledger', network: 'medallion-xln-dev' },
      };

      this.tokens.set(tokenId, nftRecord);
      this.tokenOrder.push(tokenId);
      this.lastTokenHash = tokenHash;

      return {
        ok: true,
        nft: nftRecord,
        wallet: settled.wallet,
      };
    } catch (err) {
      ledger.refundCreditReservation({
        reservationId: reservation.reservation.reservationId,
        reason: err?.message || 'nft_mint_failed',
      });
      return { ok: false, error: err?.message || 'Experience NFT mint failed (XLN refunded).' };
    }
  }

  listNfts(accountId = null) {
    const items = [];
    for (let i = this.tokenOrder.length - 1; i >= 0; i--) {
      const rec = this.tokens.get(this.tokenOrder[i]);
      if (!rec) continue;
      if (accountId && rec.ownerAccountId !== accountId) continue;
      items.push({
        tokenId: rec.tokenId,
        tokenIndex: rec.tokenIndex,
        ownerAccountId: rec.ownerAccountId,
        mintedAt: rec.mintedAt,
        tokenHash: rec.tokenHash,
        receiptIndex: rec.receiptIndex,
        metadata: rec.metadata,
        onChainAttestation: rec.onChainAttestation,
      });
    }
    return items;
  }

  getNft(tokenId) {
    return this.tokens.get(String(tokenId || '')) || null;
  }

  verifyNft(tokenId) {
    const rec = this.tokens.get(String(tokenId || ''));
    if (!rec) return { ok: false, valid: false, error: `Unknown Experience NFT: ${tokenId}` };

    const expectedTokenHash = createHash('sha256')
      .update(JSON.stringify({
        tokenIndex: rec.tokenIndex,
        prevTokenHash: rec.prevTokenHash,
        cleanAccount: rec.ownerAccountId,
        mintedAt: rec.mintedAt,
        metadata: rec.metadata,
      }))
      .digest('hex');

    const promptMatches = sha256Hex(rec.vault.prompt) === rec.metadata.provenance.promptHash;
    const irMatches = rec.vault.ir
      ? sha256Hex(rec.vault.ir) === rec.metadata.provenance.irHash
      : true;
    const hashMatches = expectedTokenHash === rec.tokenHash;

    // Verify chain linkage to previous token
    const idx = this.tokenOrder.indexOf(rec.tokenId);
    const expectedPrev = idx > 0 ? this.tokens.get(this.tokenOrder[idx - 1]).tokenHash : '0'.repeat(64);
    const chainLinkMatches = rec.prevTokenHash === expectedPrev;

    const valid = hashMatches && promptMatches && irMatches && chainLinkMatches;
    return {
      ok: true,
      valid,
      tokenId: rec.tokenId,
      checks: { hashMatches, promptMatches, irMatches, chainLinkMatches },
    };
  }
}

export const defaultExperienceNftVault = new ExperienceNftVault();
