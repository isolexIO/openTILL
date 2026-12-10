import {useMerchantFeatures} from './useMerchantFeatures';

// Collection names and browser-provided NFT requirements cannot grant a license.
export function useChipAccess(chipName){
 const {licenses,loading,refresh}=useMerchantFeatures();
 const license=licenses.find(item=>(item.name===chipName||item.chip_id===chipName)&&item.activation_status==='active'&&(item.ownership_verified===true||item.source==='included_core'&&item.included===true));
 return {isUnlocked:!!license,loading,walletAddress:license?.wallet||null,refreshAccess:refresh};
}
