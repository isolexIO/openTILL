import {Transaction} from '@solana/web3.js';
import {Buffer} from 'buffer';

export function preparedSNSTransaction(prepared, payer) {
  const quote = prepared?.quote;
  for (const key of ['network_fee_lamports', 'rent_lamports', 'total_lamports', 'platform_fee_lamports']) {
    if (!Number.isSafeInteger(quote?.[key]) || quote[key] < 0) throw new Error('Registration fee quote is invalid. Refresh and try again.');
  }
  if (quote.platform_fee_lamports !== 0 || quote.total_lamports !== quote.network_fee_lamports + quote.rent_lamports) {
    throw new Error('Registration fee quote changed. Refresh and try again.');
  }
  const transaction = Transaction.from(Buffer.from(prepared.transaction, 'base64'));
  if (transaction.feePayer?.toBase58() !== payer || !transaction.verifySignatures(false)) {
    throw new Error('The transaction does not match the selected wallet or its authority signature is invalid.');
  }
  return transaction;
}

export function verifiedSNSSignedTransaction(original, signed, payer) {
  if (signed?.feePayer?.toBase58() !== payer || !original.serializeMessage().equals(signed.serializeMessage()) || !signed.verifySignatures()) {
    throw new Error('The wallet changed the registration transaction. Review a fresh fee quote.');
  }
  return Buffer.from(signed.serialize()).toString('base64');
}
