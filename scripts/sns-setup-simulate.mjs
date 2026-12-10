import 'dotenv/config';
import {Connection,PublicKey,VersionedTransaction} from '@solana/web3.js';
import {getSnsDomainKeySync} from '@bonfida/spl-name-service';
import {buildSNSAuthorityTransfer,verifySNSAuthorityState} from '../server/sns-chain.js';

// Read-only RPC simulation. No send method, owner signature, or transaction bytes
// are emitted. SNS_SIGNER_FILE is supplied securely by the server environment.
try {
  const connection = new Connection(process.env.SOLANA_RPC_URL||'https://api.mainnet-beta.solana.com','finalized');
  const prepared = await buildSNSAuthorityTransfer(connection);
  const addresses = [getSnsDomainKeySync('opentill').pubkey.toBase58(),prepared.parent_record_address,prepared.tx.feePayer.toBase58(),prepared.authority,...prepared.preserved_records.map(record=>record.address)];
  const before = await connection.getMultipleAccountsInfoAndContext(addresses.map(address=>new PublicKey(address)),'finalized');
  const transaction = VersionedTransaction.deserialize(prepared.tx.serialize({requireAllSignatures:false}));
  const simulation = await connection.simulateTransaction(transaction,{
    commitment:'finalized',sigVerify:false,replaceRecentBlockhash:false,minContextSlot:before.context.slot,
    accounts:{encoding:'base64',addresses}
  });
  const result = {simulated:true,sent:false,error:simulation.value.err,units_consumed:simulation.value.unitsConsumed,fee_quote:prepared.fee_quote,payment_address:prepared.payment_address,logs:simulation.value.logs?.slice(-25)};
  if (!simulation.value.err) {
    const simulated = new Map(addresses.map((address,index)=>{
      const account = simulation.value.accounts?.[index];
      if (!account) {
        if(index!==3) throw new Error('Missing simulated account');
        return [address,null];
      }
      return [address,{...account,owner:new PublicKey(account.owner),data:Buffer.from(account.data[0],'base64')}];
    }));
    const overlay = new Proxy(connection,{get(target,property) {
      if (property === 'getAccountInfo') return (key,commitment)=>simulated.get(key.toBase58())||target.getAccountInfo(key,commitment);
      if (property === 'getMultipleAccountsInfo') return async (keys,commitment)=>{
        const accounts = await target.getMultipleAccountsInfo(keys,commitment);
        return keys.map((key,index)=>simulated.get(key.toBase58())||accounts[index]);
      };
      if (property === 'getProgramAccounts') return async (program,config)=>(await target.getProgramAccounts(program,config)).map(entry=>({...entry,account:simulated.get(entry.pubkey.toBase58())||entry.account}));
      const value=target[property];return typeof value==='function'?value.bind(target):value;
    }});
    result.preservation = await verifySNSAuthorityState(overlay,prepared.authority,prepared.payment_address,prepared.preserved_records);
    const payerDebit = before.value[2].lamports-simulated.get(addresses[2]).lamports;
    const authorityBefore = before.value[3]?.lamports||0,authorityAfter=simulated.get(addresses[3])?.lamports||0;
    result.cost_verification = {payer_debit_lamports:payerDebit,quoted_lamports:prepared.fee_quote.total_lamports,quote_matches:payerDebit===prepared.fee_quote.total_lamports,authority_balance_unchanged:authorityBefore===authorityAfter,preserved_record_balances_unchanged:prepared.preserved_records.every((record,index)=>before.value[index+4].lamports===simulated.get(record.address).lamports),read_slot:before.context.slot,simulation_slot:simulation.context.slot};
    if(!result.cost_verification.quote_matches||!result.cost_verification.authority_balance_unchanged)process.exitCode=1;
  } else process.exitCode=1;
  console.log(JSON.stringify(result));
} catch(error) {
  console.log(JSON.stringify({simulated:false,sent:false,error:error.code?.startsWith('SNS_')?error.code:'SNS_SIMULATION_FAILED'}));
  process.exitCode=1;
}
