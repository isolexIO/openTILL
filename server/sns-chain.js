import {PublicKey,SystemProgram,Transaction} from '@solana/web3.js';
import {createHash} from 'node:crypto';
import {getSnsDomainKeySync,NameRegistryState,NAME_PROGRAM_ID,SNS_ROOT_DOMAIN_ACCOUNT,CENTRAL_STATE,createInstruction,getHashedNameSync,Numberu32,Numberu64,createReverse,getReverseKeySync,getRecordV2Key,Record,resolve} from '@bonfida/spl-name-service';
import {SNS_PARENT,SNS_AUTHORITY,SNS_MAINNET_GENESIS,SNS_RECORDS_CLASS,snsKey,snsLabel,snsAuthorityInstructions,validateSNSPreservedRecords} from './sns-policy.js';
import {loadSNSSigner} from './sns-signer.js';
import {fail} from './workflow-store.js';
export async function buildSNS(c,label,wallet){
 label=snsLabel(label);const parent=getSnsDomainKeySync('opentill').pubkey,info=await c.getAccountInfo(parent,'finalized');
 if(!info?.owner.equals(NAME_PROGRAM_ID)||NameRegistryState.deserialize(info.data).owner.toBase58()!==SNS_AUTHORITY)throw fail(409,'Parent ownership changed or the domain is tokenized; registration is paused');
 const key=getSnsDomainKeySync(label+'.opentill').pubkey;if(await c.getAccountInfo(key,'finalized'))throw fail(409,'That name already exists on-chain; ownership reconciliation is required');
 const owner=snsKey(SNS_AUTHORITY),block=await c.getLatestBlockhash('finalized'),tx=new Transaction({feePayer:owner,recentBlockhash:block.blockhash});
 tx.add(createInstruction(NAME_PROGRAM_ID,SystemProgram.programId,key,snsKey(wallet),owner,getHashedNameSync('\0'+label),new Numberu64(await c.getMinimumBalanceForRentExemption(96)),new Numberu32(0),undefined,parent,owner));
 if(!await c.getAccountInfo(getReverseKeySync(label+'.opentill',true),'finalized'))tx.add(...await createReverse(key,'\0'+label,owner,parent,owner));
 return {tx,lastValidBlockHeight:block.lastValidBlockHeight};
}

const parentKey = () => getSnsDomainKeySync('opentill').pubkey;
const chainError = (message, code = 'SNS_CHAIN_STATE_INVALID') => fail(409,message,code);

export async function assertSNSMainnet(c) {
  if (await c.getGenesisHash() !== SNS_MAINNET_GENESIS) throw chainError('SNS registration requires Solana mainnet. Check the configured RPC network.','SNS_WRONG_NETWORK');
}

function registry(info, description) {
  if (!info || info.executable || !info.owner?.equals(NAME_PROGRAM_ID) || !Buffer.isBuffer(info.data) || info.data.length < NameRegistryState.HEADER_LEN) throw chainError(`${description} is not a valid SNS registry.`);
  try { return NameRegistryState.deserialize(info.data); }
  catch { throw chainError(`${description} has invalid SNS registry data.`); }
}

async function parentRegistry(c) {
  const key = parentKey(), state = registry(await c.getAccountInfo(key,'finalized'),'The openTILL.sns parent');
  if (!state.parentName.equals(SNS_ROOT_DOMAIN_ACCOUNT) || !state.class.equals(PublicKey.default)) throw chainError('The openTILL.sns parent class or root changed; automatic registration is paused.','SNS_PARENT_INVALID');
  return {key,state};
}

function validateReverse(info, label, parent) {
  const state = registry(info,'The SNS reverse record'), expected = Buffer.from('\0' + label,'utf8');
  if (!state.parentName.equals(parent) || !state.owner.equals(CENTRAL_STATE) || !state.class.equals(CENTRAL_STATE) || state.data.length !== expected.length + 4 || state.data.readUInt32LE(0) !== expected.length || !state.data.subarray(4).equals(expected)) throw chainError('The existing SNS reverse record does not match this name; registration is paused.','SNS_REVERSE_INVALID');
  return state;
}

function lamports(value, description) {
  if (!Number.isSafeInteger(value) || value < 0) throw fail(503,`Could not obtain a valid SNS ${description}.`,'SNS_FEE_UNAVAILABLE');
  return value;
}

async function feeQuote(c, tx, rent = 0) {
  const result = await c.getFeeForMessage(tx.compileMessage(),'finalized');
  const network = lamports(result?.value,'network fee');
  const total = lamports(network + lamports(rent,'rent amount'),'total fee');
  return {currency:'SOL',network_fee_lamports:network,rent_lamports:rent,platform_fee_lamports:0,total_lamports:total};
}

async function newTransaction(c,payer) {
  const block = await c.getLatestBlockhash('finalized');
  if (!Number.isSafeInteger(block?.lastValidBlockHeight) || block.lastValidBlockHeight <= 0) throw fail(503,'Could not prepare a recent SNS transaction.','SNS_BLOCKHASH_UNAVAILABLE');
  // A malformed RPC blockhash must fail before a server signature is produced.
  snsKey(block.blockhash);
  return {tx:new Transaction({feePayer:payer,recentBlockhash:block.blockhash}),lastValidBlockHeight:block.lastValidBlockHeight};
}

export async function getSNSReadiness(c,{loadSigner = loadSNSSigner} = {}) {
  const result = {can_register:false,configured:false,authority:null,current_owner:null,parent:SNS_PARENT,parent_address:parentKey().toBase58(),network:'mainnet-beta'};
  try {
    await assertSNSMainnet(c);
    const {state} = await parentRegistry(c);
    result.current_owner = state.owner.toBase58();
    const signer = await loadSigner();
    result.configured = true;
    result.authority = signer.publicKey.toBase58();
    if (!state.owner.equals(signer.publicKey)) {
      const original = state.owner.toBase58() === SNS_AUTHORITY;
      return {...result,code:original?'SNS_AUTHORITY_TRANSFER_REQUIRED':'SNS_PARENT_OWNER_MISMATCH',reason:original?'One-time approval by the current openTILL.sns owner is required to enable automatic registration.':'The configured SNS signer does not own openTILL.sns. Automatic registration is paused.'};
    }
    result.payment_address = await getSNSParentPayment(c);
    if (result.payment_address !== SNS_AUTHORITY) return {...result,code:'SNS_PARENT_PAYMENT_MISMATCH',reason:'The parent SOL payment address was not preserved. Complete the verified authority setup before enabling automatic registration.'};
    return {...result,can_register:true,code:'SNS_READY',reason:'Automatic registration is ready. Each account wallet pays its own network fees and rent.'};
  } catch (error) {
    return {...result,code:error.code?.startsWith('SNS_')?error.code:'SNS_RPC_UNAVAILABLE',reason:error.code?.startsWith('SNS_')?error.message:'Unable to verify the SNS parent and Solana network. Try again shortly.'};
  }
}

export async function buildUserPaidSNS(c,label,wallet,{signer} = {}) {
  label = snsLabel(label);
  const payer = snsKey(wallet);
  await assertSNSMainnet(c);
  const {key:parent,state} = await parentRegistry(c);
  signer ||= loadSNSSigner();
  const authority = signer.publicKey;
  if (!state.owner.equals(authority)) throw chainError('The dedicated SNS signer does not own openTILL.sns yet. Complete its one-time setup.','SNS_PARENT_OWNER_MISMATCH');
  if (payer.equals(authority)) throw fail(400,'Use the account wallet to own the name and pay its fees; the SNS authority cannot fund registrations.','SNS_USER_PAYER_REQUIRED');
  const key = getSnsDomainKeySync(label+'.opentill').pubkey;
  const reverseKey = getReverseKeySync(label+'.opentill',true);
  const [existing,reverse] = await Promise.all([c.getAccountInfo(key,'finalized'),c.getAccountInfo(reverseKey,'finalized')]);
  if (existing) throw chainError('That name already exists on-chain; ownership reconciliation is required.','SNS_NAME_EXISTS');
  if (reverse) validateReverse(reverse,label,parent);
  // Registrar CPI stores a borsh string: u32 byte length + the null-prefixed label.
  const reverseBytes = 96 + 4 + Buffer.byteLength('\0'+label,'utf8');
  const [nameRent,reverseRent] = await Promise.all([
    c.getMinimumBalanceForRentExemption(96,'finalized').then(v=>lamports(v,'name rent')),
    reverse?Promise.resolve(0):c.getMinimumBalanceForRentExemption(reverseBytes,'finalized').then(v=>lamports(v,'reverse rent'))
  ]);
  const prepared = await newTransaction(c,payer);
  prepared.tx.add(createInstruction(NAME_PROGRAM_ID,SystemProgram.programId,key,payer,payer,getHashedNameSync('\0'+label),new Numberu64(nameRent),new Numberu32(0),undefined,parent,authority));
  if (!reverse) prepared.tx.add(...await createReverse(key,'\0'+label,payer,parent,authority));
  const quote = await feeQuote(c,prepared.tx,nameRent+reverseRent);
  // The only server signing operation is this locally constructed SNS transaction.
  // No client-supplied transaction or arbitrary instruction reaches this signer.
  prepared.tx.partialSign(signer);
  return {...prepared,authority:authority.toBase58(),name_address:key.toBase58(),reverse_address:reverseKey.toBase58(),fee_quote:quote};
}

export async function verifySNSName(c,label,wallet) {
  label = snsLabel(label);
  const owner = snsKey(wallet);
  await assertSNSMainnet(c);
  const {key:parent} = await parentRegistry(c);
  const key = getSnsDomainKeySync(label+'.opentill').pubkey;
  const reverseKey = getReverseKeySync(label+'.opentill',true);
  const [info,reverse] = await Promise.all([c.getAccountInfo(key,'finalized'),c.getAccountInfo(reverseKey,'finalized')]);
  const state = registry(info,'The registered SNS name');
  if (!state.owner.equals(owner) || !state.parentName.equals(parent) || !state.class.equals(PublicKey.default)) throw chainError('The finalized SNS name does not belong to this account wallet under openTILL.sns.','SNS_NAME_OWNER_MISMATCH');
  validateReverse(reverse,label,parent);
  return {verified:true,domain:label+'.'+SNS_PARENT,name_address:key.toBase58(),reverse_address:reverseKey.toBase58(),owner:owner.toBase58()};
}

export async function buildSNSAuthorityTransfer(c,{signer,wallet = SNS_AUTHORITY} = {}) {
  const owner = snsKey(wallet);
  if (owner.toBase58() !== SNS_AUTHORITY) throw fail(403,'Connect the current openTILL.sns owner wallet for this one-time setup.','SNS_PARENT_OWNER_REQUIRED');
  await assertSNSMainnet(c);
  const {state} = await parentRegistry(c);
  if (!state.owner.equals(owner)) throw chainError('The openTILL.sns owner has changed. Refresh automatic registration status before continuing.','SNS_PARENT_OWNER_MISMATCH');
  signer ||= loadSNSSigner();
  if (signer.publicKey.equals(owner)) throw fail(409,'Configure a separate dedicated SNS authority before transferring parent control.','SNS_DEDICATED_SIGNER_REQUIRED');
  const paymentAddress = await getSNSParentPayment(c);
  if (paymentAddress !== SNS_AUTHORITY) throw chainError('The parent name resolves to a different payment wallet. Its owner must approve a preservation plan before authority setup.','SNS_PARENT_PAYMENT_REVIEW_REQUIRED');
  const record = getRecordV2Key('opentill',Record.SOL);
  if (await c.getAccountInfo(record,'finalized')) throw chainError('The parent already has a V2 SOL record. Review its validation before changing authority; no record has been overwritten.','SNS_PARENT_SOL_RECORD_REVIEW_REQUIRED');
  const preservedRecords = await snapshotSNSParentRecords(c,signer.publicKey);
  // Record header 96 + V2 header 8 + two Solana verifiers 64 + SOL key 32.
  const rent = lamports(await c.getMinimumBalanceForRentExemption(200,'finalized'),'SOL record rent');
  const prepared = await newTransaction(c,owner);
  prepared.tx.add(...snsAuthorityInstructions(signer.publicKey,preservedRecords));
  const quote = await feeQuote(c,prepared.tx,rent);
  prepared.tx.partialSign(signer);
  try { prepared.tx.serialize({requireAllSignatures:false}); }
  catch { throw chainError('Preserving all parent records exceeds one transaction. A reviewed staged setup is required.','SNS_SETUP_TOO_LARGE'); }
  return {...prepared,authority:signer.publicKey.toBase58(),payment_address:paymentAddress,parent_record_address:record.toBase58(),preserved_records:preservedRecords,fee_quote:quote};
}

export async function getSNSParentPayment(c) {
  await assertSNSMainnet(c);
  // The SDK resolver otherwise inherits the connection's default commitment.
  const finalized = new Proxy(c,{get(target,property) {
    if (property === 'getMultipleAccountsInfo') return keys => target.getMultipleAccountsInfo(keys,'finalized');
    if (property === 'getAccountInfo') return key => target.getAccountInfo(key,'finalized');
    const value = target[property];
    return typeof value === 'function' ? value.bind(target) : value;
  }});
  try { return (await resolve(finalized,SNS_PARENT)).toBase58(); }
  catch { throw fail(503,'Could not verify the existing openTILL.sns SOL payment destination; retry when the network is available.','SNS_PARENT_PAYMENT_UNVERIFIED'); }
}

export async function verifySNSAuthorityState(c,authority,paymentAddress,preservedRecords = []) {
  await assertSNSMainnet(c);
  const {state} = await parentRegistry(c);
  if (!state.owner.equals(snsKey(authority))) throw chainError('The finalized parent owner does not match the dedicated SNS authority.','SNS_PARENT_OWNER_MISMATCH');
  const actual = await getSNSParentPayment(c);
  if (actual !== snsKey(paymentAddress).toBase58()) throw chainError('The parent SOL payment destination does not match the approved setup.','SNS_PARENT_PAYMENT_MISMATCH');
  await verifySNSParentRecords(c,preservedRecords,{after:true});
  return {verified:true,authority:state.owner.toBase58(),payment_address:actual,preserved_records:preservedRecords.map(record=>record.type)};
}

const recordHash = data => createHash('sha256').update(data).digest('hex');

async function readSNSParentRecords(c) {
  const types = Object.values(Record).filter(type=>type!==Record.SOL);
  const entries = types.map(type=>({type,key:getRecordV2Key('opentill',type)}));
  const byKey = new Map(entries.map(entry=>[entry.key.toBase58(),entry]));
  let children;
  try {
    // One finalized account snapshot avoids mixing two RPC slots while checking
    // for newly added records and their contents.
    children = await c.getProgramAccounts(NAME_PROGRAM_ID,{commitment:'finalized',filters:[{memcmp:{offset:0,bytes:parentKey().toBase58()}}]});
  } catch { throw fail(503,'Could not inspect all parent SNS records; retry when the network is available.','SNS_PARENT_RECORDS_UNVERIFIED'); }
  const known = new Set([...entries.map(entry=>entry.key.toBase58()),getRecordV2Key('opentill',Record.SOL).toBase58()]);
  const found = new Map(),custom = [];
  for (const child of children) {
    const state = registry(child.account,'A parent SNS child');
    if (!state.parentName.equals(parentKey())) throw chainError('A returned record has an unexpected SNS parent.','SNS_PARENT_RECORD_REVIEW_REQUIRED');
    if(byKey.has(child.pubkey.toBase58()))found.set(child.pubkey.toBase58(),{...byKey.get(child.pubkey.toBase58()),info:child.account});
    else if(!known.has(child.pubkey.toBase58())&&state.class.equals(SNS_RECORDS_CLASS))custom.push({type:null,key:child.pubkey,info:child.account});
    else if(!known.has(child.pubkey.toBase58())&&!state.class.equals(PublicKey.default)&&!state.class.equals(CENTRAL_STATE))throw chainError('The parent has an unrecognized record class. Review it before changing authority.','SNS_PARENT_RECORD_REVIEW_REQUIRED');
  }
  return [...entries.flatMap(entry=>found.has(entry.key.toBase58())?[found.get(entry.key.toBase58())]:[]),...custom.sort((a,b)=>a.key.toBase58().localeCompare(b.key.toBase58()))];
}

async function snapshotSNSParentRecords(c,newOwner) {
  const entries = await readSNSParentRecords(c),records=[];
  for (const {type,key,info} of entries) {
    const state=registry(info,'An existing SNS record'),data=info.data;
    if (!state.parentName.equals(parentKey()) || !state.class.equals(SNS_RECORDS_CLASS) || !state.owner.equals(SNS_RECORDS_CLASS) || data.length<136 || data.readUInt16LE(96)!==1 || ![0,3].includes(data.readUInt16LE(98)) || !data.subarray(104,136).equals(snsKey(SNS_AUTHORITY).toBuffer())) throw chainError('An existing parent record needs a reviewed preservation plan.','SNS_PARENT_RECORD_REVIEW_REQUIRED');
    const association=data.readUInt16LE(98),associationLength=association===3?32:0,contentLength=data.readUInt32LE(100);
    if (data.length!==136+associationLength+contentLength) throw chainError('An existing parent SNS record has an unsupported layout.','SNS_PARENT_RECORD_REVIEW_REQUIRED');
    const after=Buffer.from(data);newOwner.toBuffer().copy(after,104);
    records.push({type,address:key.toBase58(),before_data_hash:recordHash(data),after_data_hash:recordHash(after),association_validation:association,content_base64:data.subarray(136+associationLength).toString('base64'),association_id_base64:data.subarray(136,136+associationLength).toString('base64')});
  }
  return validateSNSPreservedRecords(records);
}

export async function verifySNSParentRecords(c,preservedRecords,{after=false} = {}) {
  validateSNSPreservedRecords(preservedRecords);
  const entries=await readSNSParentRecords(c),saved=new Map(preservedRecords.map(record=>[record.address,record]));
  if (entries.length!==saved.size || entries.some(entry=>!saved.has(entry.key.toBase58()) || recordHash(entry.info.data)!==saved.get(entry.key.toBase58())[after?'after_data_hash':'before_data_hash'])) throw chainError('Parent SNS records changed since this setup was prepared. Prepare a fresh preservation plan.','SNS_PARENT_RECORD_CHANGED');
  return {verified:true,records:preservedRecords.map(record=>record.type)};
}
