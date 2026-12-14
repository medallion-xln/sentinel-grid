// Only the synchronous sha256(string)->hex operation used by kernel determinism.js.
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
export function createHash(name) {
  if (name !== 'sha256') throw Error('Unsupported hash');
  return { update(text) {
    const bytes = sha256(text);
    return { digest(format) {
      if (format !== 'hex') throw Error('Unsupported digest');
      return bytesToHex(bytes);
    } };
  } };
}
