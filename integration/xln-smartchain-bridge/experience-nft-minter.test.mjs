import test from 'node:test';
import assert from 'node:assert/strict';
import { XlnCreditTokenLedger } from './credit-token-ledger.mjs';
import { ExperienceNftVault, EXPERIENCE_NFT_SCHEMA } from './experience-nft-minter.mjs';
import { handleXlnSmartChainApi } from './xln-api.mjs';

test('ExperienceNftVault mints experience + prompt as verifiable XLN NFT with privacy-first hashes & 1 XLN debit', async () => {
  const ledger = new XlnCreditTokenLedger();
  const vault = new ExperienceNftVault();
  const accountId = 'creator-77';
  const before = ledger.getWalletSnapshot(accountId).creditsAvailable;

  const ir = {
    schemaVersion: 'sentinel-showcase/v1',
    title: 'Nordic Cliffside Sauna',
    summary: 'Cedar sauna pavilion overlooking a twilight fjord.',
    entities: [
      { id: 'cliff_deck', label: 'Cedar Deck', shape: 'box', position: [0, 0, 0] },
      { id: 'sauna_cabin', label: 'Timber Sauna', shape: 'box', position: [0, 1.8, -1] },
    ],
  };

  const res = await handleXlnSmartChainApi('/zeroshot/api/xln/nft/mint', {
    accountId,
    prompt: 'An isometric Nordic cliffside sauna overlooking a twilight fjord',
    ir,
    runtime: 'showcase',
    llmEngine: 'anthropic:claude-sonnet-4-20250514',
    groundingScore: 100,
    includePromptPublic: false,
  }, ledger, vault);

  assert.equal(res.ok, true);
  assert.equal(res.nft.metadata.schema, EXPERIENCE_NFT_SCHEMA);
  assert.match(res.nft.tokenId, /^xln-exp-[a-f0-9]{12}$/);
  // Privacy-first: raw prompt omitted from public metadata when includePromptPublic=false, hash committed
  assert.equal(res.nft.metadata.provenance.promptDisclosed, false);
  assert.equal(res.nft.metadata.provenance.prompt, undefined);
  assert.equal(res.nft.metadata.provenance.promptHash.length, 64);
  assert.equal(res.nft.metadata.provenance.irHash.length, 64);
  // 1 XLN atomic debit
  assert.equal(res.wallet.creditsAvailable, before - 1);

  // Verify cryptographic integrity
  const verify = await handleXlnSmartChainApi('/zeroshot/api/xln/nft/verify', { tokenId: res.nft.tokenId }, ledger, vault);
  assert.equal(verify.ok, true);
  assert.equal(verify.valid, true);
  assert.deepEqual(verify.checks, { hashMatches: true, promptMatches: true, irMatches: true, chainLinkMatches: true });

  // List & retrieve replayable vault bundle
  const list = await handleXlnSmartChainApi('/zeroshot/api/xln/nft/list', { accountId }, ledger, vault);
  assert.equal(list.ok, true);
  assert.equal(list.nfts.length, 1);
  assert.equal(list.nfts[0].tokenId, res.nft.tokenId);

  const fetched = await handleXlnSmartChainApi('/zeroshot/api/xln/nft/get', { tokenId: res.nft.tokenId }, ledger, vault);
  assert.equal(fetched.ok, true);
  assert.equal(fetched.nft.vault.ir.title, 'Nordic Cliffside Sauna');
});

test('ExperienceNftVault detects tampered prompt or IR and rejects empty mints', async () => {
  const ledger = new XlnCreditTokenLedger();
  const vault = new ExperienceNftVault();

  const empty = await vault.mintExperienceNft({ accountId: 'creator-88', prompt: '', ledger });
  assert.equal(empty.ok, false);

  const minted = await vault.mintExperienceNft({
    accountId: 'creator-88',
    prompt: 'Floating amethyst crystal bazaar',
    includePromptPublic: true,
    ledger,
  });
  assert.equal(minted.ok, true);
  assert.equal(minted.nft.metadata.provenance.prompt, 'Floating amethyst crystal bazaar');

  // Tamper with stored prompt -> verifyNft must catch it
  minted.nft.vault.prompt = 'Tampered prompt';
  const check = vault.verifyNft(minted.nft.tokenId);
  assert.equal(check.valid, false);
  assert.equal(check.checks.promptMatches, false);
});
