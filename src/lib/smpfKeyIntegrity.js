import nacl from 'tweetnacl';
import bs58 from 'bs58';
// Re-derive the public key from the seed; fromSecretKey alone trusts the
// embedded public-key bytes and cannot detect old malformed keypairs.
export function validateWalletKey(secret,expectedAddress){
 if(!(secret instanceof Uint8Array)||secret.length!==64)throw Error('Wallet backup must contain a complete 64-byte Solana keypair.');
 const pair=nacl.sign.keyPair.fromSeed(secret.subarray(0,32));
 try{
  if(!nacl.verify(pair.secretKey,secret))throw Error('The wallet keypair is inconsistent. Keep your original backup and contact support before making changes.');
  const address=bs58.encode(pair.publicKey);
  if(expectedAddress&&address!==expectedAddress)throw Error('This backup or private key belongs to a different wallet.');
  return address;
 }finally{pair.secretKey.fill(0);}
}
