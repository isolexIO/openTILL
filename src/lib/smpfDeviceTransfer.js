import {authOrigin} from './canonicalAuth.js';

export function walletRestoreUrl(origin,address,customer=false){
 const url=new URL(customer?'/CustomerPortal':'/SMPFWalletOnboarding',authOrigin(origin));url.searchParams.set(customer?'wallet':'restore',customer?'restore':'1');
 if(address)url.searchParams.set('address',address);
 return url.href;
}
export function backupFilename(address){return `opentill-smpf-wallet-${address.slice(0,8)}.json`;}
export function downloadBackup(backup,address){
 const url=URL.createObjectURL(new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}));
 const a=document.createElement('a');a.href=url;a.download=backupFilename(address);document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
