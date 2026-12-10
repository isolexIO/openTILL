import React from 'react';
import ChipsMerchantWorkspace from './ChipsMerchantWorkspace.jsx';

// Use as a React Router element in an existing protected merchant route.
// merchantId MUST be derived from the authenticated session by the parent.
export default function ChipsMerchantRoute({merchantId}){
 if(!merchantId)return <p role="alert">Merchant session required.</p>;
 return <ChipsMerchantWorkspace merchantId={merchantId}/>;
}
