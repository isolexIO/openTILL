import {Buffer} from 'buffer';

// Solana libraries need Buffer during module evaluation, before any wallet
// adapter or React effect runs. Install it before dynamically loading the app.
export function installBrowserGlobals(target=globalThis){
  if(typeof target.Buffer?.from!=='function')target.Buffer=Buffer;
  if(typeof target.global==='undefined')target.global=target;
  return target.Buffer;
}
installBrowserGlobals();
