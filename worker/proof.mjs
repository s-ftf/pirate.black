import { createHash } from 'node:crypto';
import { createMessage, readKey, readSignature, verify } from 'openpgp';
import { check, SubmissionError } from '../assets/js/article.mjs';

// Sign exactly the bytes going into Git. The public signature URL is bound
// to the version as well as the page, so an edit never inherits an old proof.
export function proofPath(kind, id, content) {
  const hash = createHash('sha256').update(content).digest('hex');
  return 'assets/proofs/' + kind + '/' + id + '/' + hash + '.asc';
}

export async function verifyProof(content, armor, keys) {
  check(typeof armor === 'string' && armor.length < 16384 &&
    /^-----BEGIN PGP SIGNATURE-----\r?\n[\s\S]+\n-----END PGP SIGNATURE-----\s*$/.test(armor) &&
    !armor.includes('PRIVATE KEY'), 'Upload only a detached ASCII-armored GPG signature.');
  try {
    const eligible = keys.filter(key => !key.revoked && key.raw_key &&
      (!key.expires_at || Date.parse(key.expires_at) > Date.now()));
    // One unsupported public key must not prevent use of another valid key.
    const results = await Promise.allSettled(eligible.map(async ({raw_key}) => {
      const armoredKey = raw_key.startsWith('"') ? JSON.parse(raw_key) : raw_key;
      return readKey({armoredKey});
    }));
    const verificationKeys = results.filter(r => r.status === 'fulfilled').map(r => r.value);
    if (!verificationKeys.length) throw new Error();
    const message = await createMessage({binary: new TextEncoder().encode(content)});
    const signature = await readSignature({armoredSignature: armor});
    const {signatures} = await verify({message, signature, verificationKeys});
    if (signatures.length !== 1) throw new Error();
    await signatures[0].verified;
    // Store a clean re-encoding, never arbitrary metadata from the upload.
    return signature.armor();
  } catch {
    throw new SubmissionError('The signature does not match this revision and an active GPG key on your GitHub account. Download and sign the source again.');
  }
}
