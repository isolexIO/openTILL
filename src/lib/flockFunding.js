import { Transaction } from '@solana/web3.js';
import { checkFundingMessage, FundingError } from '../../shared/flock-funding.js';

const decode = text => Transaction.from(Uint8Array.from(atob(text), char => char.charCodeAt(0)));
const encode = bytes => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));

export async function signFunding(prepared, budget, signer, signTransaction, current) {
  const unsigned = prepared.transaction;
  let original;
  try {
    original = decode(unsigned);
    const memo = original.instructions.at(-1);
    if (original.feePayer?.toBase58() !== signer || original.signatures.length !== 1 || original.signature ||
        prepared.vault !== signer || budget.vault !== signer || budget.id !== prepared.id || budget.status !== 'prepared' ||
        !budget.payer || !prepared.policy.includes('Dedicated payer ' + budget.payer + '\n') ||
        memo?.programId.toBase58() !== 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr' ||
        new TextDecoder().decode(memo.data) !== prepared.policy) throw Error();
  } catch {
    throw new FundingError('The prepared transaction does not match this Flock budget. Refresh before signing.');
  }
  let result;
  try {
    // Some adapters mutate the transaction. Keep an independent copy for validation.
    result = await signTransaction(decode(unsigned));
  } catch (error) {
    const reason = error?.error || error?.cause || error;
    const cancelled = reason?.code === 4001 || /user (rejected|declined|cancelled|canceled)/i.test(reason?.message || '');
    throw new FundingError(cancelled ? 'The wallet declined the request. Nothing was submitted.' :
      'The wallet could not finish signing. Reconnect the configured vault wallet and prepare again.');
  }
  if (!current()) throw new FundingError('The connected wallet or budget changed while signing. Nothing was submitted.');
  try {
    // A versioned adapter can wrap a legacy wire message. Verify the returned
    // bytes, including the signature, instead of trusting methods on the wrapper.
    const bytes = result.serialize({requireAllSignatures:false,verifySignatures:false});
    const signed = Transaction.from(bytes);
    checkFundingMessage(original,signed);
    const encoded = encode(bytes);
    if (encode(signed.serialize()) !== encoded) throw Error();
    return encoded;
  } catch (error) {
    if (error instanceof FundingError) throw error;
    throw new FundingError('The wallet returned an unreadable or unsupported signature. No funding was submitted.');
  }
}
