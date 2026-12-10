// Read-only sandbox credential/MID check. No database writes, schema changes,
// terminal commands, authorization, captures, voids or refunds are performed.
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {readCardPointeConfig,cardPointeMerchantConfig} from '../cardpointe-config.js';
import {createCardPointeGatewayClient,CardPointeError} from '../cardpointe-gateway-client.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const usage='Usage: node server/scripts/check-cardpointe-sandbox.mjs --merchant <local-merchant-UUID> [--gateway]\nOnly a sandbox inquireMerchant GET is supported. Credentials come from the private CardPointe configuration file; the MID comes from the saved sandbox merchant binding.';
function refusal(code,message){return Object.assign(new Error(message),{code});}
export function parseCardPointeSandboxArgs(args) {
  if(args.length===1&&args[0]==='--help')return {help:true};
  let merchant_id,gateway=false;
  for(let i=0;i<args.length;i++) {
    if(args[i]==='--merchant'&&!merchant_id&&uuid.test(args[i+1]||''))merchant_id=args[++i];
    else if(args[i]==='--gateway'&&!gateway)gateway=true;
    else throw refusal('CARDPOINTE_CHECK_USAGE',usage);
  }
  if(!merchant_id)throw refusal('CARDPOINTE_CHECK_USAGE',usage);
  return {merchant_id,gateway:true};
}
const snapshotMatches=(a,b)=>['merchant_id','merchant_ambassador_id','merchant_dealer_id','ambassador_id'].every(key=>(a?.[key]||null)===(b?.[key]||null));
export async function runCardPointeSandboxCheck(input,{store,loadConfig=readCardPointeConfig,gatewayFactory=createCardPointeGatewayClient}={}) {
  if(!input||Object.keys(input).some(key=>!['merchant_id','gateway'].includes(key))||!uuid.test(input.merchant_id||'')||input.gateway!==true)throw refusal('CARDPOINTE_CHECK_USAGE',usage);
  const report={ok:false,environment:'sandbox',operation:'inquireMerchant',merchant_id:input.merchant_id,provider_request_made:false,gateway_access_verified:false,provider_attribution_verified:false,live_payments_enabled:false};
  try {
    const merchant=await store.merchant(input.merchant_id);
    if(!merchant)throw refusal('CARDPOINTE_CHECK_MERCHANT','The local merchant does not exist.');
    const binding=await store.binding(input.merchant_id,'sandbox');
    if(!binding||binding.merchant_id!==input.merchant_id||binding.environment!=='sandbox'||!/^\d{4,16}$/.test(binding.processing_mid||''))throw refusal('CARDPOINTE_CHECK_BINDING','Save a sandbox CardPointe processing MID for this merchant first.');
    report.mid_last4=binding.processing_mid.slice(-4);
    const config=cardPointeMerchantConfig(await loadConfig('sandbox'),input.merchant_id);
    if(config.environment!=='sandbox'||!config.configured)throw refusal('CARDPOINTE_CHECK_CONFIG','Configure the sandbox credentials in the private CardPointe configuration file.');
    if(!Array.isArray(config.allowed_sales_codes)||!config.allowed_sales_codes.includes(binding.sales_code))throw refusal('CARDPOINTE_CHECK_ATTRIBUTION','The saved sales code is not authorized in the sandbox configuration.');
    if(!snapshotMatches(binding.referral_snapshot,await store.snapshot(merchant)))throw refusal('CARDPOINTE_CHECK_ATTRIBUTION','The saved merchant referral changed. Reconcile its CardPointe binding first.');
    const client=gatewayFactory({environment:'sandbox',merchantId:binding.processing_mid,site:config.gateway?.site,username:config.gateway?.username,password:config.gateway?.password});
    report.provider_request_made=true;
    const result=await client.inquireMerchant();
    if(result?.merchid!==binding.processing_mid)throw refusal('CARDPOINTE_CHECK_RESPONSE','The sandbox response did not match the saved processing MID.');
    report.gateway_access_verified=true;
    report.merchant_enabled=typeof result.enabled==='boolean'?result.enabled:null;
    report.ok=true;
    report.next_action='Sandbox Gateway access was verified only. Merchant attribution, terminal provisioning and payment certification remain separate; no payment was sent.';
  } catch(error) {
    // Output is constructed from known categories, never provider bodies,
    // arbitrary error messages, private configuration or database exceptions.
    const messages={
      CARDPOINTE_CHECK_MERCHANT:'The local merchant does not exist.',
      CARDPOINTE_CHECK_BINDING:'Save the merchant sandbox binding and assigned processing MID first.',
      CARDPOINTE_CHECK_CONFIG:'Configure valid sandbox Gateway credentials in the private configuration file.',
      CARDPOINTE_CHECK_ATTRIBUTION:'Reconcile the sandbox sales code and merchant referral before checking access.',
      CARDPOINTE_CHECK_RESPONSE:'The provider response did not match the configured merchant.',
      CARDPOINTE_CONFIG:'The private CardPointe configuration could not be loaded.',
      CARDPOINTE_INVALID_INPUT:'The configured sandbox Gateway fields are invalid.',
      CARDPOINTE_ACCESS:'CardPointe rejected the configured sandbox access.',
      CARDPOINTE_TIMEOUT:'The sandbox inquiry timed out. No payment was sent.',
      CARDPOINTE_TRANSPORT:'The CardPointe sandbox could not be reached.',
      CARDPOINTE_RESPONSE:'The sandbox returned an invalid merchant response.',
      CARDPOINTE_RESPONSE_MISMATCH:'The sandbox returned a different merchant.',
      CARDPOINTE_PROVIDER:'The sandbox provider could not complete the inquiry.',
      ER_NO_SUCH_TABLE:'The CardPointe binding schema has not been installed.',
    };
    const code=Object.hasOwn(messages,error?.code)?error.code:'CARDPOINTE_CHECK_FAILED';
    report.error_code=code;report.next_action=messages[code]||'The read-only sandbox check failed. Ask Super Admin to inspect server configuration and database availability.';
    if(error instanceof CardPointeError&&Number.isInteger(error.provider_status))report.provider_http_status=error.provider_status;
  }
  return report;
}
export async function main(args=process.argv.slice(2)) {
  let pool;
  try {
    const input=parseCardPointeSandboxArgs(args);
    if(input.help){console.log(usage);return 0;}
    ({default:pool}=await import('../db.js'));
    const {createCardPointeStore}=await import('../cardpointe-store.js');
    const report=await runCardPointeSandboxCheck(input,{store:createCardPointeStore(pool)});
    console.log(JSON.stringify(report,null,2));return report.ok?0:1;
  } catch(error) {
    if(error?.code==='CARDPOINTE_CHECK_USAGE'){console.error(usage);return 2;}
    console.error(JSON.stringify({ok:false,environment:'sandbox',error_code:'CARDPOINTE_CHECK_FAILED',next_action:'The read-only sandbox check could not start. Check database access and server configuration.'}));return 1;
  } finally {if(pool)await pool.end().catch(()=>{});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)process.exitCode=await main();
