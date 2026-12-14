import {createCipheriv, createDecipheriv, hkdfSync, randomBytes} from 'node:crypto';
import bs58 from 'bs58';
import {Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction} from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, unpackMint, unpackAccount, getTransferFeeConfig, getEpochFee,
  calculateFee, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction, createTransferCheckedWithFeeInstruction, getAccountLen, getExtensionTypes,
  getAccountTypeOfMintType, ExtensionType,
} from '@solana/spl-token';
import {grossBonusAmount, verifyLighthouseImmutability} from './signup-bonus-vault.js';
import {checkFundingMessage, feePolicy, FundingError} from '../shared/flock-funding.js';
import {bonusDisplay} from './signup-bonus-core.js';

const MAINNET = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const MEMO = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const FINAL = 'finalized';
class FlockError extends Error {}
function check(ok, message, status = 409) {
  if (!ok) throw Object.assign(new FlockError(message), {status});
}
const safe = fn => async (...args) => {
  try { return await fn(...args); }
  catch (err) {
    if (err instanceof FlockError) throw err;
    check(false, 'Unable to verify Flock payment details. Check the network and vault configuration.', 503);
  }
};
function units(value, places) {
  const match = typeof value === 'string' && /^(0|[1-9]\d{0,15})(?:\.(\d+))?$/.exec(value);
  check(match && (match[2]?.length || 0) <= places, 'Enter an exact decimal amount with supported precision.', 400);
  const result = BigInt(match[1] + (match[2] || '').padEnd(places, '0'));
  check(result > 0n, 'Enter a positive amount.', 400);
  return result;
}
function validId(id) {
  check(typeof id === 'string' && /^[\w:-]{1,100}$/.test(id), 'Invalid Flock reference.', 400);
  return id;
}
function address(text, wallet = true) {
  let key;
  try { key = new PublicKey(text); } catch {}
  check(key && key.toBase58() === text && (!wallet || PublicKey.isOnCurve(key.toBytes())), 'Invalid Solana address.', 400);
  return key;
}
function memo(owner, policy) {
  return new TransactionInstruction({programId: MEMO, keys: [{pubkey: owner, isSigner: true, isWritable: false}], data: Buffer.from(policy)});
}
function fundingKey(secret, id) {
  check(typeof secret === 'string' && secret.length >= 32, 'A stable server encryption secret is required.', 503);
  return hkdfSync('sha256', secret, 'opentill-flock-mainnet-v1', 'duc-budget-payer:' + validId(id), 32);
}
function binding(b, ctx) {
  return Buffer.from(JSON.stringify([MAINNET, ctx.mint.toBase58(), ctx.program.toBase58(), ctx.decimals,
    b.id, b.vault, b.source, b.payer, units(b.amount, 4).toString(), units(b.daily_duc, 4).toString(),
    units(b.fee_sol, 9).toString(), Number(b.last_height), b.policy, b.transaction]));
}
function seal(keypair, budget, ctx, secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', fundingKey(secret, budget.id), iv);
  cipher.setAAD(binding(budget, ctx));
  return Buffer.concat([iv, cipher.update(keypair.secretKey), cipher.final(), cipher.getAuthTag()]).toString('base64');
}
function unlock(budget, ctx, secret) {
  check(budget.vault === ctx.vault.toBase58() && budget.source === ctx.source.toBase58(),
    'Vault configuration changed. Authorize a new Flock budget.');
  try {
    const bytes = Buffer.from(budget.cipher, 'base64');
    if (bytes.length !== 92 || bytes.toString('base64') !== budget.cipher) throw Error();
    const cipher = createDecipheriv('aes-256-gcm', fundingKey(secret, budget.id), bytes.subarray(0, 12));
    cipher.setAAD(binding(budget, ctx));
    cipher.setAuthTag(bytes.subarray(-16));
    const signer = Keypair.fromSecretKey(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]));
    if (signer.publicKey.toBase58() !== budget.payer) throw Error();
    return signer;
  } catch { check(false, 'Flock budget integrity check failed. Verify the original server encryption secret and budget.', 503); }
}
function transfer(ctx, source, destination, owner, amount) {
  const net = units(amount, 4) * ctx.scale;
  const gross = grossBonusAmount(net, ctx.fee);
  const fee = ctx.fee ? calculateFee(ctx.fee, gross) : 0n;
  check(gross <= 18446744073709551615n && gross - fee === net, 'DUC transfer cannot deliver this exact amount.', 400);
  const args = [source, ctx.mint, destination, owner, gross, ctx.decimals];
  const instruction = ctx.fee ? createTransferCheckedWithFeeInstruction(...args, fee, [], ctx.program)
    : createTransferCheckedInstruction(...args, [], ctx.program);
  return {instruction, gross, fee};
}
function tokenAccount(ctx, key, info, owner) {
  let account;
  try { account = unpackAccount(key, info, ctx.program); } catch {}
  check(account?.isInitialized && !account.isFrozen && account.owner.equals(owner) && account.mint.equals(ctx.mint),
    'DUC account unavailable or owner changed.');
  return account;
}
async function costs(rpc, tx, ctx, newAta, allocation = 0) {
  const size = ctx.program.equals(TOKEN_PROGRAM_ID) ? 165 :
    getAccountLen([...getExtensionTypes(ctx.info.tlvData).map(getAccountTypeOfMintType)
      .filter(type => type !== ExtensionType.Uninitialized), ExtensionType.ImmutableOwner]);
  const [{value: fee}, rent, reserve, balance] = await Promise.all([
    rpc.getFeeForMessage(tx.compileMessage(), FINAL), newAta ? rpc.getMinimumBalanceForRentExemption(size, FINAL) : 0,
    rpc.getMinimumBalanceForRentExemption(0, FINAL), rpc.getBalance(tx.feePayer, FINAL),
  ]);
  check([fee, rent, reserve, balance].every(Number.isSafeInteger) && fee > 0 && fee <= 1_000_000 &&
    (!newAta || rent > 0) && reserve > 0, 'Unable to verify network fees and account rent.', 503);
  check(!allocation || allocation >= reserve + fee, 'Allocate enough SOL for a rent-exempt Flock payer and network fees.');
  check(balance >= fee + rent + reserve + allocation, 'Insufficient SOL for Flock network fees and account rent.');
  return fee + rent;
}
function signedTransaction(raw) {
  try {
    if (typeof raw !== 'string' || raw.length > 1700) throw Error();
    const tx = Transaction.from(Buffer.from(raw, 'base64'));
    if (tx.signatures.length !== 1 || !tx.verifySignatures() || tx.serialize().toString('base64') !== raw) throw Error();
    return tx;
  } catch { check(false, 'A valid, unmodified signed Flock transaction is required.', 400); }
}

// Production obtains public vault configuration only. The existing dispenser
// and bonus authorities never sign, delegate or approve anything for Flock.
export function createFlockChain({
  rpc, vaultProvider = async () => (await import('./duc-dispenser-routes.js')).signupBonusVaultContext(false),
  secret = () => process.env.DUC_DISPENSER_SECRET || process.env.SESSION_SECRET || process.env.JWT_SECRET,
} = {}) {
  async function mainnet() {
    rpc ??= new Connection(process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com', {
      commitment: FINAL, disableRetryOnRateLimit: true,
      fetch: (url, opts) => fetch(url, {...opts, redirect: 'error', signal: AbortSignal.timeout(12000)}),
    });
    check(await rpc.getGenesisHash() === MAINNET, 'Flock payments require Solana mainnet.', 503);
  }
  async function context(signer) {
    await mainnet();
    const config = await vaultProvider();
    if (signer !== undefined) check(signer === config.vault, 'Connect the configured DUC vault wallet.', 403);
    const vault = address(config.vault), source = address(config.source, false);
    const mint = address(process.env.DUC_MINT_ADDRESS || 'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4', false);
    check(config.mint === mint.toBase58(), 'Configured vault mint does not match DUC.');
    const [account, from] = await Promise.all([rpc.getAccountInfo(mint, FINAL), rpc.getAccountInfo(source, FINAL)]);
    const program = account?.owner;
    check(program && (program.equals(TOKEN_PROGRAM_ID) || program.equals(TOKEN_2022_PROGRAM_ID)), 'Unsupported DUC mint.');
    const info = unpackMint(mint, account, program), decimals = info.decimals;
    check(info.isInitialized && decimals >= 4 && decimals <= 9, 'Unsupported DUC precision.');
    const fees = getTransferFeeConfig(info);
    const fee = fees ? getEpochFee(fees, BigInt((await rpc.getEpochInfo(FINAL)).epoch)) : null;
    const ctx = {vault, source, program, mint, info, decimals, scale: 10n ** BigInt(decimals - 4), fee};
    return {...ctx, inventory: tokenAccount(ctx, source, from, vault).amount};
  }
  const prepareFlockBudget = safe(async ({id, amount, daily_duc, fee_sol, signer}) => {
    validId(id);
    check(typeof signer === 'string', 'Connect the configured DUC vault wallet.', 403);
    check(units(daily_duc, 4) <= units(amount, 4), 'The daily DUC limit exceeds the funded budget.', 400);
    const allocation = units(fee_sol, 9);
    check(allocation <= 1_000_000_000n, 'Allocate at most 1 SOL per Flock budget.', 400);
    const ctx = await context(signer);
    const key = Keypair.generate(), payer = key.publicKey;
    const target = getAssociatedTokenAddressSync(ctx.mint, payer, false, ctx.program);
    const {instruction, gross, fee} = transfer(ctx, ctx.source, target, ctx.vault, amount);
    check(ctx.inventory >= gross, 'The DUC vault cannot fund this budget and its transfer fee.');
    const policy = [
      'openTILL Flock mainnet budget ' + id, 'Dedicated payer ' + payer.toBase58(),
      'Vault debit ' + bonusDisplay(gross, ctx.decimals) + ' DUC including ' + bonusDisplay(fee, ctx.decimals) + ' DUC transfer fee.',
      'Fund ' + amount + ' DUC. Daily cap ' + daily_duc + ' DUC including payout transfer fees.',
      'Allocate ' + fee_sol + ' SOL for fees and account rent. Vault pays setup fees and initial token account rent.',
      feePolicy,
    ].join('\n');
    const block = await rpc.getLatestBlockhash(FINAL);
    const tx = new Transaction({feePayer: ctx.vault, recentBlockhash: block.blockhash}).add(
      createAssociatedTokenAccountIdempotentInstruction(ctx.vault, target, payer, ctx.mint, ctx.program),
      instruction, SystemProgram.transfer({fromPubkey: ctx.vault, toPubkey: payer, lamports: allocation}), memo(ctx.vault, policy));
    await costs(rpc, tx, ctx, true, Number(allocation));
    const transaction = tx.serialize({requireAllSignatures: false, verifySignatures: false}).toString('base64');
    const result = {vault: signer, source: ctx.source.toBase58(), payer: payer.toBase58(), transaction, policy,
      last_height: block.lastValidBlockHeight};
    return {...result, cipher: seal(key, {...result, id, amount, daily_duc, fee_sol}, ctx, secret())};
  });
  async function verifyFunding(budget, actual) {
    const ctx = await context();
    unlock(budget, ctx, secret());
    const expected = Transaction.from(Buffer.from(budget.transaction, 'base64'));
    check(expected.feePayer.equals(ctx.vault), 'The funding wallet does not match the configured vault.', 400);
    try { checkFundingMessage(expected, actual); }
    catch (error) {
      check(false, error instanceof FundingError ? error.message : 'Invalid Flock budget signature.', 400);
    }
    try { await verifyLighthouseImmutability(rpc, actual); }
    catch { check(false, 'Unable to verify the wallet safety program. Funding blocked.', 503); }
    check(await rpc.getBlockHeight(FINAL) <= Number(budget.last_height), 'Flock budget authorization expired.');
    await costs(rpc, actual, ctx, true, Number(units(budget.fee_sol, 9)));
    return expected;
  }
  const signFlockBudget = safe(async ({budget, signed}) => {
    const actual = signedTransaction(signed);
    await verifyFunding(budget, actual);
    return {signature: bs58.encode(actual.signature), raw: signed};
  });
  const buildFlockPayment = safe(async ({budget, id, wallet, amount}) => {
    validId(id);
    const ctx = await context();
    const key = unlock(budget, ctx, secret()), payer = key.publicKey, recipient = address(wallet);
    check(!recipient.equals(ctx.vault) && !recipient.equals(payer), 'Choose an independent operator wallet.');
    const from = getAssociatedTokenAddressSync(ctx.mint, payer, false, ctx.program);
    const to = getAssociatedTokenAddressSync(ctx.mint, recipient, false, ctx.program);
    const {instruction, gross, fee} = transfer(ctx, from, to, payer, amount);
    check(gross <= units(budget.daily_duc, 4) * ctx.scale, 'Payout including transfer fees exceeds the daily cap.');
    const [source, target, block] = await Promise.all([
      rpc.getAccountInfo(from, FINAL), rpc.getAccountInfo(to, FINAL), rpc.getLatestBlockhash(FINAL),
    ]);
    const inventory = tokenAccount(ctx, from, source, payer);
    check(!inventory.delegate && !inventory.closeAuthority && inventory.amount >= gross, 'Flock inventory changed or exhausted.');
    const tx = new Transaction({feePayer: payer, recentBlockhash: block.blockhash});
    if (target) tokenAccount(ctx, to, target, recipient);
    else tx.add(createAssociatedTokenAccountIdempotentInstruction(payer, to, recipient, ctx.mint, ctx.program));
    tx.add(instruction, memo(payer, 'openTILL Flock payout ' + id + ' budget ' + budget.id));
    const cost_lamports = await costs(rpc, tx, ctx, !target);
    check(BigInt(cost_lamports) <= units(budget.fee_sol, 9), 'Network costs exceed the Flock SOL allocation.');
    tx.sign(key);
    const debit = (gross + ctx.scale - 1n) / ctx.scale;
    return {signature: bs58.encode(tx.signature), raw: tx.serialize().toString('base64'),
      last_height: block.lastValidBlockHeight, cost_lamports, gross_raw: String(gross), token_fee_raw: String(fee),
      decimals: ctx.decimals, gross_duc: String(debit / 10000n) + '.' + String(debit % 10000n).padStart(4, '0')};
  });
  const flockTxStatus = safe(async (signature, lastHeight) => {
    await mainnet();
    check(typeof signature === 'string' && bs58.decode(signature).length === 64 &&
      Number.isSafeInteger(Number(lastHeight)) && Number(lastHeight) > 0, 'Invalid Flock transaction reference.', 400);
    // Read height first so a transaction cannot land between a miss and expiry.
    const height = await rpc.getBlockHeight(FINAL);
    const {value} = await rpc.getSignatureStatuses([signature], {searchTransactionHistory: true});
    const status = value[0];
    if (status?.confirmationStatus === FINAL && status.err !== undefined) return status.err === null ? 'finalized' : 'failed';
    return status === null && Number.isSafeInteger(height) && height > Number(lastHeight) ? 'expired' : 'pending';
  });
  const broadcastFlock = safe(async (raw, budget) => {
    const tx = signedTransaction(raw);
    // A wallet assertion can follow the memo. Only the authenticated budget
    // path may use that layout. Always send the exact bytes that were signed.
    const original = budget ? await verifyFunding(budget, tx) : tx;
    const last = original.instructions.at(-1);
    const prefix = budget ? 'openTILL Flock mainnet budget ' + budget.id + '\n' : 'openTILL Flock payout ';
    check(last?.programId.equals(MEMO) && last.data.toString().startsWith(prefix),
      'Expected a signed Flock transaction.', 400);
    if (!budget) await mainnet();
    const signature = await rpc.sendRawTransaction(Buffer.from(raw, 'base64'),
      {skipPreflight: false, preflightCommitment: FINAL, maxRetries: 2});
    check(signature === bs58.encode(tx.signature), 'Flock submission could not be verified.', 503);
    return signature;
  });
  return {prepareFlockBudget, signFlockBudget, buildFlockPayment, flockTxStatus, broadcastFlock};
}

export const {prepareFlockBudget, signFlockBudget, buildFlockPayment, flockTxStatus, broadcastFlock} = createFlockChain();
