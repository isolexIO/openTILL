export async function signupWithSelectedWallet({walletName,address,signMessage,isCurrent=()=>true,registration,termsAcceptance,authenticateWallet,authenticatePhantom}){
 if(!walletName||!address||typeof signMessage!=='function')throw new Error('Choose and connect your wallet first.');
 if(!isCurrent())throw new Error('Wallet changed. Please try again.');
 const options={address,signMessage,purpose:'signup',registration,termsAcceptance,isCurrent};
 // An explicitly selected Solflare/Jupiter/mobile wallet must never be
 // replaced by the separate Phantom compatibility connection.
 return walletName==='Phantom'
  ? authenticatePhantom({...options,expectedAddress:address})
  : authenticateWallet(options);
}
