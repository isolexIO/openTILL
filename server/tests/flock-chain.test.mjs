import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createDecipheriv, hkdfSync, randomBytes, randomUUID} from 'node:crypto';
import bs58 from 'bs58';
import {ComputeBudgetProgram, Keypair, PublicKey, SystemInstruction, SystemProgram,
  Transaction, TransactionInstruction} from '@solana/web3.js';
import {
  ACCOUNT_SIZE, AccountLayout, AccountState, AccountType, ExtensionType, MintLayout, TransferFeeConfigLayout,
  TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync,
  decodeTransferCheckedInstruction, decodeTransferCheckedWithFeeInstruction,
} from '@solana/spl-token';
import {createFlockChain} from '../flock-chain.js';
import {signFunding} from '../../src/lib/flockFunding.js';
import {VersionedTransaction} from '@solana/web3.js';
import {LIGHTHOUSE_ID} from '../signup-bonus-vault.js';

// Ephemeral keys and account layouts only. No connection or real vault is used.
const pub = () => Keypair.generate().publicKey;
const parse = text => Transaction.from(Buffer.from(text, 'base64'));
function mock(withFee = false) {
  const vault = Keypair.generate(), mint = new PublicKey(process.env.DUC_MINT_ADDRESS || 'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4');
  const program = withFee ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  const ata = owner => getAssociatedTokenAddressSync(mint, owner, false, program);
  const source = ata(vault.publicKey), operator = pub();
  const accounts = new Map();
  function fund(owner, amount = 1_000_000_000_000n, changes = {}) {
    const data = Buffer.alloc(ACCOUNT_SIZE);
    AccountLayout.encode({
      mint, owner, amount, state: AccountState.Initialized, delegateOption: 0, delegate: PublicKey.default,
      isNativeOption: 0, isNative: 0n, delegatedAmount: 0n, closeAuthorityOption: 0, closeAuthority: PublicKey.default, ...changes,
    }, data);
    accounts.set(ata(owner).toBase58(), {owner: program, data});
  }
  // Existing vault has a dispenser delegate. It must never appear as a signer.
  fund(vault.publicKey, undefined, {delegateOption: 1, delegate: pub(), delegatedAmount: 300n});
  const data = Buffer.alloc(withFee ? ACCOUNT_SIZE + 5 + TransferFeeConfigLayout.span : MintLayout.span);
  MintLayout.encode({mintAuthorityOption: 0, mintAuthority: PublicKey.default, decimals: 9, isInitialized: true,
    freezeAuthorityOption: 0, freezeAuthority: PublicKey.default, supply: 1_000_000_000_000n}, data);
  if (withFee) {
    data[ACCOUNT_SIZE] = AccountType.Mint;
    data.writeUInt16LE(ExtensionType.TransferFeeConfig, ACCOUNT_SIZE + 1);
    data.writeUInt16LE(TransferFeeConfigLayout.span, ACCOUNT_SIZE + 3);
    const fees = {epoch: 1n, maximumFee: 2_000_000_000n, transferFeeBasisPoints: 100};
    TransferFeeConfigLayout.encode({transferFeeConfigAuthority: pub(), withdrawWithheldAuthority: pub(),
      withheldAmount: 0n, olderTransferFee: {...fees, transferFeeBasisPoints: 0}, newerTransferFee: fees}, data, ACCOUNT_SIZE + 5);
  }
  accounts.set(mint.toBase58(), {owner: program, data});
  const config = {mint: mint.toBase58(), source: source.toBase58(), vault: vault.publicKey.toBase58()};
  const input = {id: randomUUID(), signer: config.vault, amount: '100.0000', daily_duc: '10.0000', fee_sol: '0.050000001'};
  const secret = randomBytes(32).toString('hex');
  const sent = [];
  const hash = pub().toBase58();
  const rpc = {
    getGenesisHash: async () => '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
    getLatestBlockhash: async () => ({blockhash: hash, lastValidBlockHeight: 1234}),
    getBlockHeight: async () => 1230, getEpochInfo: async () => ({epoch: 2}),
    getFeeForMessage: async () => ({value: 5000}), getBalance: async () => 100_000_000,
    getMinimumBalanceForRentExemption: async size => size ? 2_000_000 : 900_000,
    getAccountInfo: async key => accounts.get(key.toBase58()) ?? null,
    sendRawTransaction: async (bytes, options) => {
      sent.push({bytes, options});
      return bs58.encode(Transaction.from(bytes).signature);
    },
  };
  const chain = createFlockChain({rpc, vaultProvider: async () => config, secret: () => secret});
  const build = async () => ({...input, ...await chain.prepareFlockBudget(input)});
  function sign(budget, change = () => {}) {
    const tx = parse(budget.transaction);
    change(tx);
    tx.sign(vault);
    return tx.serialize().toString('base64');
  }
  const pay = (budget, changes) => chain.buildFlockPayment({
    budget, id: randomUUID(), wallet: operator.toBase58(), amount: '1.2345', ...changes,
  });
  return {chain, input, config, secret, rpc, build, sign, pay, operator, fund, ata, vault, program, sent};
}

for (const withFee of [false, true]) test('exact isolated funding and payout with ' + (withFee ? 'Token-2022 fees' : 'legacy SPL'), async () => {
  const f = mock(withFee);
  const budget = await f.build();
  const expected = net => withFee ? (net * 100n + 98n) / 99n : net;
  const decode = instruction => withFee ? decodeTransferCheckedWithFeeInstruction(instruction, f.program)
    : decodeTransferCheckedInstruction(instruction, f.program);
  const unsigned = parse(budget.transaction), payer = new PublicKey(budget.payer);
  assert.ok(!unsigned.signature && unsigned.feePayer.equals(f.vault.publicKey));
  assert.equal(unsigned.instructions.length, 4);
  const [create, deposit, allocate, memo] = unsigned.instructions;
  assert.ok(create.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID));
  const funding = decode(deposit);
  assert.equal(funding.data.amount, expected(100_000_000_000n));
  assert.equal(funding.data.amount - (funding.data.fee ?? 0n), 100_000_000_000n);
  assert.equal(funding.keys.source.pubkey.toBase58(), budget.source);
  assert.ok(funding.keys.destination.pubkey.equals(f.ata(payer)));
  const sol = SystemInstruction.decodeTransfer(allocate);
  assert.equal(sol.lamports, 50_000_001n);
  assert.ok(sol.fromPubkey.equals(f.vault.publicKey) && sol.toPubkey.equals(payer));
  assert.equal(memo.data.toString(), budget.policy);
  for (const part of [budget.id, budget.daily_duc, budget.amount, budget.fee_sol, budget.payer]) assert.ok(budget.policy.includes(part));
  const signed = f.sign(budget);
  const authorization = await f.chain.signFlockBudget({budget, signed});
  assert.equal(authorization.raw, signed);
  assert.equal(authorization.signature, bs58.encode(parse(signed).signature));
  await assert.rejects(f.pay(budget), /account unavailable/);
  f.fund(payer, 100_000_000_000n);
  const payment = await f.pay(budget);
  assert.equal(payment.cost_lamports, 2_005_000);
  const tx = parse(payment.raw);
  assert.ok(tx.feePayer.equals(payer) && tx.verifySignatures());
  assert.equal(tx.instructions.length, 3);
  const payout = decode(tx.instructions[1]);
  assert.ok(payout.keys.source.pubkey.equals(f.ata(payer)));
  assert.ok(payout.keys.destination.pubkey.equals(f.ata(f.operator)));
  assert.equal(payout.data.amount, expected(1_234_500_000n));
  assert.equal(payout.data.amount - (payout.data.fee ?? 0n), 1_234_500_000n);
  assert.equal(payment.gross_raw, String(payout.data.amount));
  assert.equal(payment.gross_duc, withFee ? '1.2470' : '1.2345');
  assert.equal(payment.token_fee_raw, String(payout.data.fee ?? 0n));
  assert.equal(payment.decimals, 9);
  assert.equal(payment.last_height, 1234);
  f.fund(f.operator);
  const existing = await f.pay(budget);
  assert.equal(existing.cost_lamports, 5000);
  assert.equal(parse(existing.raw).instructions.length, 2);
  assert.notEqual(existing.signature, payment.signature);
  assert.equal(f.sent.length, 0);
  assert.equal(await f.chain.broadcastFlock(payment.raw), payment.signature);
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].bytes.toString('base64'), payment.raw);
  assert.equal(f.sent[0].options.skipPreflight, false);
});

test('funding instructions, blockhash and authenticated budget terms must remain unchanged', async () => {
  const f = mock(), budget = await f.build(), signed = f.sign(budget);
  const altered = [
    budget.transaction, signed + '==', f.sign(budget, tx => { tx.recentBlockhash = pub().toBase58(); }),
    f.sign(budget, tx => { tx.instructions[1].data[1] ^= 1; }),
    f.sign(budget, tx => { tx.instructions[2].data[4] ^= 1; }),
    f.sign(budget, tx => { tx.instructions.pop(); }),
  ];
  for (const value of altered) await assert.rejects(f.chain.signFlockBudget({budget, signed: value}), {status: 400});
  const next = await f.build();
  assert.notEqual(next.payer, budget.payer);
  for (const change of [
    {daily_duc: '11'}, {amount: '101'}, {fee_sol: '0.9'}, {id: randomUUID()}, {last_height: 9999},
    {transaction: next.transaction}, {policy: 'changed'}, {payer: next.payer}, {cipher: next.cipher},
  ]) {
    await assert.rejects(f.chain.signFlockBudget({budget: {...budget, ...change}, signed}), /integrity/);
    await assert.rejects(f.pay({...budget, ...change}), /integrity/);
  }
  const bytes = Buffer.from(budget.cipher, 'base64');
  for (const [salt, info] of [['opentill-duc-dispenser', 'sale-delegate-v1'], ['opentill-referral-autopay', 'usdc-delegate-v1']]) {
    const d = createDecipheriv('aes-256-gcm', hkdfSync('sha256', f.secret, salt, info, 32), bytes.subarray(0, 12));
    d.setAuthTag(bytes.subarray(-16));
    d.update(bytes.subarray(12, -16));
    assert.throws(() => d.final());
  }
  f.rpc.getBlockHeight = async () => 1235;
  await assert.rejects(f.chain.signFlockBudget({budget, signed}), /expired/);
  assert.equal(f.sent.length, 0);
});

const limit = (units = 200_000) => ComputeBudgetProgram.setComputeUnitLimit({units});
const price = (microLamports = 100_000n) => ComputeBudgetProgram.setComputeUnitPrice({microLamports});
function balanceGuard(target) {
  const data = Buffer.alloc(12);
  data[0] = 5;
  data.writeBigUInt64LE(20_000_000n, 3);
  return new TransactionInstruction({programId:LIGHTHOUSE_ID, data,
    keys:[{pubkey:target, isSigner:false, isWritable:false}]});
}

function mockLighthouse(f) {
  const owner = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
  const stateKey = pub(), program = {owner, executable:true, data:Buffer.alloc(36)};
  const state = {owner, executable:false, data:Buffer.alloc(13)};
  program.data.writeUInt32LE(2);
  stateKey.toBuffer().copy(program.data, 4);
  state.data.writeUInt32LE(3);
  const original = f.rpc.getAccountInfo;
  f.rpc.getAccountInfo = async (key, commitment) => key.equals(LIGHTHOUSE_ID) ? program :
    key.equals(stateKey) ? state : original(key, commitment);
  return {program, state};
}

test('a missing, non-executable or upgradeable safety program blocks signing and direct broadcast', async () => {
  const f = mock(), budget = await f.build();
  const signed = f.sign(budget, tx => tx.add(balanceGuard(f.vault.publicKey)));
  async function blocked() {
    await assert.rejects(f.chain.signFlockBudget({budget, signed}), {status:503});
    await assert.rejects(f.chain.broadcastFlock(signed, budget), {status:503});
    assert.equal(f.sent.length, 0);
  }
  await blocked();
  const {program, state} = mockLighthouse(f);
  program.executable = false;
  await blocked();
  program.executable = true;
  state.data[12] = 1; // Upgrade authority is still present.
  await blocked();
});

test('bounded compute settings preserve the actual signed funding message through the inclusive fee cap', async () => {
  const f = mock(), budget = await f.build();
  for (const [settings, fee] of [
    [[limit()], 5_000],
    [[price(), limit()], 25_000],
    // ceil(200,000 * 4,975,000 / 1,000,000) + 5,000 base.
    [[limit(), price(4_975_000n)], 1_000_000],
  ]) {
    const signed = f.sign(budget, tx => tx.instructions.unshift(...settings));
    const fees = [];
    f.rpc.getFeeForMessage = async message => { fees.push(message.serialize()); return {value:fee}; };
    const result = await f.chain.signFlockBudget({budget, signed});
    assert.equal(result.raw, signed);
    assert.ok(fees.some(message => Buffer.from(message).equals(parse(signed).serializeMessage())));
    assert.equal(f.sent.length, 0);
  }
});

test('high priority fees, duplicate compute settings and excessive RPC totals cannot authorize funding', async () => {
  const f = mock(), budget = await f.build();
  // A low mock quote cannot override the priority fee encoded in the signed packet.
  for (const settings of [
    [limit(), price(4_975_001n)], [limit(1_400_000), price(1_000_000n)],
    [limit(1_400_001)], [limit(0)], [limit(), limit()], [price(), price()],
    [ComputeBudgetProgram.requestHeapFrame({bytes:65_536})],
  ]) {
    const signed = f.sign(budget, tx => tx.instructions.unshift(...settings));
    await assert.rejects(f.chain.signFlockBudget({budget, signed}));
    await assert.rejects(f.chain.broadcastFlock(signed, budget));
  }
  const signed = f.sign(budget, tx => tx.instructions.unshift(limit(), price()));
  f.rpc.getFeeForMessage = async () => ({value:1_000_001});
  await assert.rejects(f.chain.signFlockBudget({budget, signed}));
  await assert.rejects(f.chain.broadcastFlock(signed, budget));
  assert.equal(f.sent.length, 0);
});

test('up to four trailing immutable balance assertions are allowed only with the matching funding budget', async () => {
  const f = mock(true), budget = await f.build(), other = await f.build();
  mockLighthouse(f);
  f.rpc.getFeeForMessage = async () => ({value:25_000});
  const targets = [f.vault.publicKey, new PublicKey(budget.payer), new PublicKey(budget.source), f.ata(new PublicKey(budget.payer))];
  for (const count of [1, 4]) {
    const signed = f.sign(budget, tx => {
      tx.instructions.unshift(limit(), price());
      tx.add(...targets.slice(0, count).map(balanceGuard));
    });
    const before = f.sent.length;
    const {raw, signature} = await f.chain.signFlockBudget({budget, signed});
    assert.equal(raw, signed);
    await assert.rejects(f.chain.broadcastFlock(raw));
    await assert.rejects(f.chain.broadcastFlock(raw, other));
    assert.equal(f.sent.length, before);
    assert.equal(await f.chain.broadcastFlock(raw, budget), signature);
    assert.equal(f.sent.length, before + 1);
    assert.equal(f.sent.at(-1).bytes.toString('base64'), signed);
    assert.equal(f.sent.at(-1).options.skipPreflight, false);
  }
});

test('browser and server agree on wallet-mutated and wrapped legacy funding bytes',async()=>{
  for (const fee of [false,true]) {
    const f=mock(fee), budget={...await f.build(),status:'prepared'};
    mockLighthouse(f);
    for (const wrapped of [true,false]) {
      const signed=await signFunding(budget,budget,budget.vault,async tx=>{
        tx.instructions.unshift(limit(),price());
        tx.add(balanceGuard(f.vault.publicKey));
        tx.sign(f.vault);
        return wrapped ? VersionedTransaction.deserialize(tx.serialize()) : tx;
      },()=>true);
      const verified=await f.chain.signFlockBudget({budget,signed});
      assert.equal(verified.raw,signed);
      assert.equal(f.sent.length,0);
    }
  }
});

test('browser detects in-place edits, wallet changes and rejection without leaking adapter diagnostics',async()=>{
  const f=mock(), b={...await f.build(),status:'prepared'};
  const sign=(fn,current=()=>true)=>signFunding(b,b,b.vault,fn,current);
  const mutate=change=>async tx=>{change(tx);tx.sign(f.vault);return tx;};
  await assert.rejects(sign(mutate(tx=>{tx.instructions[1].data[1]^=1;})),/changed the Flock funding/);
  await assert.rejects(sign(mutate(tx=>{tx.recentBlockhash=pub().toBase58();})),/blockhash/);
  await assert.rejects(sign(mutate(tx=>tx.instructions.unshift(limit(),price(4_975_001n)))),/0.001 SOL/);
  await assert.rejects(sign(mutate(()=>{}),()=>false),/connected wallet or budget changed/);
  await assert.rejects(sign(async()=>{throw Object.assign(Error('private adapter error'),{code:4001});}),/declined/);
  await assert.rejects(sign(async()=>{throw Error('sensitive details');}),e=>/could not finish/.test(e.message)&&!e.message.includes('sensitive'));
  await assert.rejects(sign(async tx=>tx),/signature/);
  let called=false;
  await assert.rejects(signFunding({...b,policy:'incorrect'},b,b.vault,()=>{called=true;},()=>true),/does not match/);
  assert.equal(called,false);
  assert.equal(f.sent.length,0);
});

test('a valid guard cannot conceal altered funds, accounts, authorization text or an added spend', async () => {
  const f = mock(), budget = await f.build();
  mockLighthouse(f);
  const extra = () => SystemProgram.transfer({fromPubkey:f.vault.publicKey, toPubkey:pub(), lamports:1});
  for (const mutate of [
    tx => { tx.recentBlockhash = pub().toBase58(); },
    tx => { tx.instructions[1].keys[2].pubkey = pub(); }, // DUC destination
    tx => { tx.instructions[2].keys[1].pubkey = pub(); }, // SOL destination
    tx => { tx.instructions[1].data[1] ^= 1; },
    tx => { tx.instructions[2].data[4] ^= 1; },
    tx => { tx.instructions[3].data[tx.instructions[3].data.length - 1] ^= 1; },
    tx => { tx.instructions.splice(3, 0, extra()); },
    tx => { tx.add(extra()); },
  ]) {
    const signed = f.sign(budget, tx => {
      mutate(tx);
      tx.instructions.unshift(limit());
      tx.add(balanceGuard(f.vault.publicKey));
    });
    await assert.rejects(f.chain.signFlockBudget({budget, signed}));
    await assert.rejects(f.chain.broadcastFlock(signed, budget));
  }
  assert.equal(f.sent.length, 0);
});

test('wallet guards reject write and close variants, extra writable accounts, unknown programs and excessive count', async () => {
  const f = mock(), budget = await f.build();
  mockLighthouse(f);
  const guard = () => balanceGuard(f.vault.publicKey);
  for (const mutate of [
    ...[0, 1, 255].map(opcode => ix => { ix.data[0] = opcode; }),
    ix => { ix.data = Buffer.from([5]); },
    ix => { ix.keys[0] = {pubkey:pub(), isSigner:false, isWritable:true}; },
    ix => { ix.keys.push({pubkey:pub(), isSigner:false, isWritable:false}); },
    ix => { ix.programId = pub(); },
    (_ix,tx) => { tx.add(guard(), guard(), guard(), guard()); },
  ]) {
    const signed = f.sign(budget, tx => {
      const ix = guard();
      mutate(ix, tx);
      tx.add(ix);
    });
    await assert.rejects(f.chain.signFlockBudget({budget, signed}));
    await assert.rejects(f.chain.broadcastFlock(signed, budget));
  }
  assert.equal(f.sent.length, 0);
});

test('limits include transfer fees, reject invalid decimals, recycled wallets, changed accounts and low balances', async () => {
  const f = mock(true);
  for (const change of [{amount: '1e4'}, {amount: '1.00001'}, {daily_duc: '0'}, {daily_duc: '101'},
    {fee_sol: '0.0000000001'}, {fee_sol: '1.000000001'}, {fee_sol: '0.0001'}, {signer: undefined}, {signer: pub().toBase58()}]) {
    await assert.rejects(f.chain.prepareFlockBudget({...f.input, ...change}));
  }
  const budget = await f.build(), payer = new PublicKey(budget.payer);
  f.fund(payer);
  for (const amount of ['0', '1e-4', '-10', '1.00001', '10', 1]) await assert.rejects(f.pay(budget, {amount}));
  for (const wallet of [budget.vault, budget.payer, 'bad', f.ata(payer).toBase58()]) await assert.rejects(f.pay(budget, {wallet}));
  f.fund(payer, 1n);
  await assert.rejects(f.pay(budget), /exhausted/);
  f.fund(payer, undefined, {delegateOption: 1, delegate: pub()});
  await assert.rejects(f.pay(budget), /inventory/);
  f.fund(payer);
  f.rpc.getBalance = async () => 5000;
  await assert.rejects(f.pay(budget), /Insufficient SOL/);
  f.config.vault = pub().toBase58();
  await assert.rejects(f.pay(budget), /owner changed/);
  assert.equal(f.sent.length, 0);
});

test('status needs finality, genesis is checked, RPC errors are sanitized and lookup never submits', async () => {
  const f = mock(), budget = await f.build();
  const {signature, raw} = await f.chain.signFlockBudget({budget, signed: f.sign(budget)});
  let status = null;
  f.rpc.getSignatureStatuses = async () => ({value: [status]});
  const check = () => f.chain.flockTxStatus(signature, 1234);
  assert.equal(await check(), 'pending');
  f.rpc.getBlockHeight = async () => 1235;
  assert.equal(await check(), 'expired');
  status = {confirmationStatus: 'confirmed', err: {fixture: true}};
  assert.equal(await check(), 'pending');
  status.confirmationStatus = 'finalized';
  assert.equal(await check(), 'failed');
  status.err = null;
  assert.equal(await check(), 'finalized');
  f.rpc.getGenesisHash = async () => 'devnet';
  await assert.rejects(check(), /mainnet/);
  await assert.rejects(f.chain.broadcastFlock(raw), /Expected a signed Flock/);
  await assert.rejects(f.chain.broadcastFlock(raw, budget), /mainnet/);
  await assert.rejects(f.build(), /mainnet/);
  f.rpc.getGenesisHash = async () => { throw Error('private-rpc-details'); };
  await assert.rejects(check(), e => e.status === 503 && !e.message.includes('private-rpc-details'));
  assert.equal(f.sent.length, 0);
});
