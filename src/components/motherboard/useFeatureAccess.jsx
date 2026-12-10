import {useMerchantFeatures} from './useMerchantFeatures';

export function useFeatureAccess(requiredFlags=[]){
 const {hasFeature,loading,refresh}=useMerchantFeatures();
 const missingFlags=requiredFlags.filter(flag=>!hasFeature(flag));
 return {hasAccess:!loading&&missingFlags.length===0,loading,missingFlags,refresh};
}
