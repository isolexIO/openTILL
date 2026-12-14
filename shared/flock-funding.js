// Compare decoded wire transactions, never mutable objects returned by a wallet.
// The only extra instructions allowed are bounded Solana compute settings and
// assertions from a program whose immutability the server verifies on mainnet.
import { ComputeBudgetProgram } from '@solana/web3.js';

export const feePolicy = 'Vault setup network fee capped at 0.001 SOL including priority fee.';
const safetyProgram = 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95';
const memoProgram = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export class FundingError extends Error {}

function ensure(ok, message) {
  if (!ok) throw new FundingError(message);
}

const sameBytes = (a,b) => a.length === b.length && a.every((v,i) => v === b[i]);
const sameInstruction = (a,b) => b && a.programId.equals(b.programId) && sameBytes(a.data,b.data) &&
  a.keys.length === b.keys.length && a.keys.every((key,i) => key.pubkey.equals(b.keys[i].pubkey) &&
    key.isSigner === b.keys[i].isSigner && key.isWritable === b.keys[i].isWritable);

export function checkFundingMessage(original, signed) {
  ensure(signed.signatures.length === 1 && signed.feePayer?.equals(original.feePayer) &&
    signed.signatures[0].publicKey.equals(original.feePayer), 'Sign with the configured DUC vault wallet.');
  ensure(original.recentBlockhash === signed.recentBlockhash,
    'The wallet refreshed the transaction blockhash. Prepare a fresh budget and sign it promptly.');
  ensure(signed.verifySignatures(), 'The vault signature could not be verified. Reconnect the vault wallet.');
  if (sameBytes(original.serializeMessage(),signed.serializeMessage())) return;
  const memo = original.instructions.at(-1);
  ensure(memo?.programId.toBase58() === memoProgram && new TextDecoder().decode(memo.data).endsWith(feePolicy),
    'Prepare a new budget to review the network fee limit.');
  const expected = original.compileMessage();
  const actual = signed.compileMessage();
  const keys = new Set(expected.accountKeys.map(k => k.toBase58()));
  const compute = ComputeBudgetProgram.programId.toBase58();
  const seen = new Set();
  for (const [i,key] of actual.accountKeys.entries()) {
    const address = key.toBase58();
    ensure(!seen.has(address), 'The wallet repeated a transaction account.');
    seen.add(address);
    if (keys.has(address)) {
      const j = expected.accountKeys.findIndex(k => k.equals(key));
      ensure(actual.isAccountSigner(i) === expected.isAccountSigner(j) &&
        actual.isAccountWritable(i) === expected.isAccountWritable(j),
        'The wallet changed account permissions for the Flock budget.');
      continue;
    }
    ensure(!actual.isAccountSigner(i) && !actual.isAccountWritable(i) &&
      (address === compute || address === safetyProgram), 'The wallet added an unexpected account.');
  }
  let limit, price, guards=0, index=0;
  const badFee = 'The wallet added an invalid or duplicate network fee instruction.';
  for (const ix of signed.instructions) {
    const program = ix.programId.toBase58();
    const bytes = ix.data;
    if (program === compute) {
      ensure(!ix.keys.length,badFee);
      const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      if (bytes[0] === 2 && bytes.length === 5 && limit === undefined) {
        limit = view.getUint32(1,true);
        ensure(limit > 0 && limit <= 1_400_000,badFee);
      } else if (bytes[0] === 3 && bytes.length === 9 && price === undefined) {
        price = view.getBigUint64(1,true);
      } else throw new FundingError(badFee);
    } else if (program === safetyProgram) {
      ensure(++guards <= 4 && ix.keys.length === 1 && keys.has(ix.keys[0].pubkey.toBase58()) &&
        bytes.length >= 2 && bytes.length <= 512 && [5,6,9,10].includes(bytes[0]),
        'The wallet added an unsupported safety instruction.');
    } else {
      ensure(sameInstruction(ix,original.instructions[index++]),
        'The wallet changed the Flock funding instructions, account permissions or budget terms.');
    }
  }
  ensure(index === original.instructions.length, 'The wallet removed a Flock funding instruction.');
  // Conservative maximum when the wallet does not specify a compute limit.
  const priority = (BigInt(limit ?? 1_400_000)*(price ?? 0n)+999_999n)/1_000_000n;
  ensure(5000n + priority <= 1_000_000n,
    'The funding network fee exceeds 0.001 SOL. Lower the wallet priority fee and prepare again.');
}
