import React from 'react';
import ChipsModuleManager from './ChipsModuleManager.jsx';
import DisplayChipsAdmin from './DisplayChipsAdmin.jsx';
// Mount in an existing authenticated merchant page with a server-authorized merchantId.
// Do not derive merchantId from an untrusted query string.
export default function ChipsDashboard({merchantId}){
 return <main aria-label="Merchant Chips dashboard">
  <h1>openTILL Chips</h1>
  <p>Review merchant module entitlements. Purchases and integrations are not yet available.</p>
  <DisplayChipsAdmin merchantId={merchantId}/>
  <ChipsModuleManager merchantId={merchantId}/>
 </main>;
}
