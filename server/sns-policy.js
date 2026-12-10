import {PublicKey,Transaction} from '@solana/web3.js';
import {NAME_PROGRAM_ID,getSnsDomainKeySync,transferInstruction,createRecord,updateRecord,Record,getRecordV2Key,deserializeRecordContent,serializeRecordContent,setRecordStalenessVerifier,setRecordRoaVerifier,validateRecordRoa} from '@bonfida/spl-name-service';
import bs58 from 'bs58';
import {fail} from './workflow-store.js';
export const SNS_PARENT='opentill.sns';
export const SNS_AUTHORITY='8RWipAdJDVsK68ZExHRcJU77smhrnxayT5omWjLYhhtj';
export const SNS_MAINNET_GENESIS='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
export function snsLabel(value){let s=String(value||'').trim().normalize('NFC').toLowerCase();if(s.endsWith('.'+SNS_PARENT))s=s.slice(0,-SNS_PARENT.length-1);if(!/^[a-z0-9\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D-]+$/u.test(s)||Array.from(s).length<3||Array.from(s).length>32||s.startsWith('-')||s.endsWith('-')||/^[\uFE0F\u200D]/u.test(s))throw fail(400,'Use 3–32 lowercase letters, numbers, hyphens or emojis, without dots or spaces');return s;}
export function snsSigned(unsigned,signed){let a,b;try{a=Transaction.from(Buffer.from(unsigned,'base64'));b=Transaction.from(Buffer.from(signed,'base64'));}catch{throw fail(400,'Invalid transaction');}if(!a.serializeMessage().equals(b.serializeMessage())||!b.verifySignatures()||b.feePayer?.toBase58()!==SNS_AUTHORITY)throw fail(400,'Sign the exact prepared registration with the openTILL.sns owner wallet');return {bytes:b.serialize(),signature:bs58.encode(b.signature)};}
export function snsKey(value){try{return new PublicKey(value);}catch{throw fail(400,'Valid Solana destination wallet required');}}

function parseSNSPair(prepared, signed) {
  try {
    const decode = value => {
      if (typeof value !== 'string' || value.length > 2000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error('invalid');
      const bytes = Buffer.from(value, 'base64');
      if (bytes.toString('base64') !== value) throw new Error('invalid');
      return Transaction.from(bytes);
    };
    const a = decode(prepared), b = decode(signed);
    if (!a.serializeMessage().equals(b.serializeMessage())) throw new Error('changed');
    return [a,b];
  } catch {
    throw fail(400, 'Sign the exact prepared SNS transaction; its wallet, instructions or blockhash changed.', 'SNS_TRANSACTION_CHANGED');
  }
}

function requiredSigners(tx) {
  const message = tx.compileMessage();
  return message.accountKeys.slice(0, message.header.numRequiredSignatures).map(key => key.toBase58());
}

export function snsUserSigned(prepared, signed, wallet, authority) {
  const payer = snsKey(wallet).toBase58(), parentOwner = snsKey(authority).toBase58();
  const [a,b] = parseSNSPair(prepared, signed);
  const keys = requiredSigners(a);
  const parentSignature = a.signatures.find(entry => entry.publicKey.toBase58() === parentOwner)?.signature;
  if (payer === parentOwner || a.feePayer?.toBase58() !== payer || keys.length !== 2 || !keys.includes(payer) || !keys.includes(parentOwner) || !parentSignature || !a.verifySignatures(false) || !b.verifySignatures()) {
    throw fail(400, 'The account wallet must sign its own registration and fees, together with the authorized SNS parent signer.', 'SNS_SIGNATURE_INVALID');
  }
  return {bytes:b.serialize(),signature:bs58.encode(b.signature)};
}

export function snsAuthoritySigned(prepared, signed, authority, preservedRecords = []) {
  const destination = snsKey(authority), owner = snsKey(SNS_AUTHORITY);
  const [a,b] = parseSNSPair(prepared, signed);
  const expected = new Transaction({feePayer:owner,recentBlockhash:a.recentBlockhash}).add(...snsAuthorityInstructions(destination,preservedRecords));
  const keys = requiredSigners(a);
  const serverSignature = a.signatures.find(entry => entry.publicKey.equals(destination))?.signature;
  if (destination.equals(owner) || !a.serializeMessage().equals(expected.serializeMessage()) || keys.length !== 2 || !keys.includes(SNS_AUTHORITY) || !keys.includes(destination.toBase58()) || !serverSignature || !a.verifySignatures(false) || !b.verifySignatures()) {
    throw fail(400, 'The current openTILL.sns owner must sign the exact prepared authority setup, preserving the existing SOL payment address.', 'SNS_AUTHORITY_SIGNATURE_INVALID');
  }
  return {bytes:b.serialize(),signature:bs58.encode(b.signature)};
}

// Atomic parent setup also keeps SNS wallet resolution on the original owner.
// The new authority controls names only; it is never the SOL payment destination.
export const SNS_RECORDS_PROGRAM = createRecord(SNS_PARENT,Record.SOL,SNS_AUTHORITY,snsKey(SNS_AUTHORITY),snsKey(SNS_AUTHORITY)).programId;
export const SNS_RECORDS_CLASS = PublicKey.findProgramAddressSync([SNS_RECORDS_PROGRAM.toBuffer()],SNS_RECORDS_PROGRAM)[0];

export function validateSNSPreservedRecords(records) {
  if (!Array.isArray(records) || records.length > 64) throw fail(409,'The saved SNS record preservation plan is invalid.','SNS_RECORD_SNAPSHOT_INVALID');
  const seen = new Set();
  for (const record of records) {
    const custom=record?.type===null;
    if (!record || (!custom&&!Object.values(Record).includes(record.type)) || record.type===Record.SOL || seen.has(record.address) || (!custom&&record.address!==getRecordV2Key('opentill',record.type).toBase58()) || ![0,3].includes(record.association_validation) || (custom&&record.association_validation!==0) || !/^[a-f0-9]{64}$/.test(record.before_data_hash) || !/^[a-f0-9]{64}$/.test(record.after_data_hash)) throw fail(409,'The saved SNS record preservation plan is invalid.','SNS_RECORD_SNAPSHOT_INVALID');
    if(custom&&(Object.values(Record).some(type=>getRecordV2Key('opentill',type).toBase58()===record.address)||snsKey(record.address).equals(getSnsDomainKeySync('opentill').pubkey)))throw fail(409,'The custom SNS record preservation plan is invalid.','SNS_RECORD_SNAPSHOT_INVALID');
    seen.add(record.address);
    for (const field of ['content_base64','association_id_base64']) {
      if (typeof record[field]!=='string' || record[field].length>5500 || Buffer.from(record[field],'base64').toString('base64')!==record[field]) throw fail(409,'The saved SNS record preservation plan is invalid.','SNS_RECORD_SNAPSHOT_INVALID');
    }
    const association = Buffer.from(record.association_id_base64,'base64');
    if (association.length!==(record.association_validation===3?32:0)) throw fail(409,'The saved SNS record association is invalid.','SNS_RECORD_SNAPSHOT_INVALID');
    if (record.association_validation===3) {
      const content = Buffer.from(record.content_base64,'base64');
      try { if (!serializeRecordContent(deserializeRecordContent(content,record.type),record.type).equals(content)) throw new Error('changed'); }
      catch { throw fail(409,'An SNS record cannot be preserved byte-for-byte automatically.','SNS_RECORD_CONTENT_UNSUPPORTED'); }
    }
  }
  return records;
}

export function snsAuthorityInstructions(authority, preservedRecords = []) {
  const owner = snsKey(SNS_AUTHORITY), destination = snsKey(authority);
  const instructions = [
    transferInstruction(NAME_PROGRAM_ID,getSnsDomainKeySync('opentill').pubkey,destination,owner),
    createRecord(SNS_PARENT,Record.SOL,SNS_AUTHORITY,destination,owner),
    setRecordStalenessVerifier(SNS_PARENT,Record.SOL,destination,owner,destination),
    setRecordRoaVerifier(SNS_PARENT,Record.SOL,destination,owner,owner),
    validateRecordRoa(SNS_PARENT,Record.SOL,destination,owner,owner)
  ];
  for (const record of validateSNSPreservedRecords(preservedRecords)) {
    // Refreshing staleness clears the association flag but retains its bytes.
    // Reset an unverified record first, then restore exactly the same content/RoA.
    if (record.association_validation===3) instructions.push(updateRecord(SNS_PARENT,record.type,deserializeRecordContent(Buffer.from(record.content_base64,'base64'),record.type),destination,owner));
    const staleness = setRecordStalenessVerifier(SNS_PARENT,record.type||Record.Url,destination,owner,destination);
    // Generic V2 records have an unknown hashed name but the same verified SNS
    // parent/class and program layout. Only their record account key differs.
    if(record.type===null)staleness.keys[3].pubkey=snsKey(record.address);
    instructions.push(staleness);
    if (record.association_validation===3) instructions.push(setRecordRoaVerifier(SNS_PARENT,record.type,destination,owner,new PublicKey(Buffer.from(record.association_id_base64,'base64'))));
  }
  return instructions;
}
