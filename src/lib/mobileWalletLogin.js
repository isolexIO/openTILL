// Open one association from the tap, then fetch and sign the challenge inside it.
export async function authenticateMobileWallet({signIn,createChallenge,verifyChallenge,purpose='login',invitation,termsAcceptance,onStage=()=>{}}) {
 let prepared;
 onStage('Approve the connection in your wallet…');
 const signed = await signIn(async address=>{
  onStage('Preparing your sign-in message…');
  const challenge=await createChallenge({address,purpose,invitation,termsAcceptance});
  if(!challenge?.nonce || typeof challenge.message!=='string' || !challenge.message)throw new Error('Invalid wallet challenge');
  prepared={address,...challenge};
  onStage('Approve the sign-in message in your wallet…');
  return challenge;
 });
 if(!prepared || signed.address!==prepared.address || signed.message!==prepared.message)throw new Error('Wallet changed during sign-in. Please try again.');
 onStage('Verifying your signature…');
 return verifyChallenge({nonce:prepared.nonce,address:prepared.address,signature:Array.from(signed.signature),purpose});
}
