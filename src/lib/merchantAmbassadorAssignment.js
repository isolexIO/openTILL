export function assignmentResponse(data) {
  const assignment=data?.assignment;
  if(data?.success!==true || !Number.isSafeInteger(assignment?.version) || assignment.version<0
    || !Array.isArray(data.ambassadors) || typeof data.locked!=='boolean'
    || data.can_reset_unsubmitted_north_request!==undefined&&typeof data.can_reset_unsubmitted_north_request!=='boolean'
    || ![null,undefined].includes(assignment.ambassador_id)&&typeof assignment.ambassador_id!=='string'
    || ![null,undefined].includes(assignment.dealer_id)&&typeof assignment.dealer_id!=='string'
    || data.ambassadors.some(ambassador=>!ambassador||typeof ambassador.id!=='string'||!ambassador.id)) {
    throw new Error('Assignment details could not be verified. Refresh before saving.');
  }
  return data;
}

export function assignmentRequest(merchantId,context,ambassadorId,resetUnsubmittedNorth=false) {
  if(!merchantId || !context || context.locked || !Number.isSafeInteger(context.assignment?.version)
    || context.assignment.version<0 || !context.ambassadors?.some(ambassador=>ambassador.id===ambassadorId)) {
    throw new Error('Refresh and choose an active approved ambassador before saving.');
  }
  const needsReset=context.can_reset_unsubmitted_north_request===true;
  if(needsReset&&resetUnsubmittedNorth!==true)throw new Error('Confirm restarting the unsubmitted North setup request before assigning this merchant.');
  return {merchant_id:merchantId,ambassador_id:ambassadorId,version:context.assignment.version,...(needsReset?{reset_unsubmitted_north_request:true}:{})};
}

export function ambassadorNetworkKeys(ambassador) {
  return [...new Set([ambassador?.id,ambassador?.legacy_dealer_id].filter(value=>typeof value==='string'&&value))];
}

export function mergeMerchantNetworks(groups) {
  return [...new Map(groups.flat().filter(merchant=>merchant?.id).map(merchant=>[merchant.id,merchant])).values()];
}
