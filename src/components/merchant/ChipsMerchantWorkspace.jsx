import React,{useState} from 'react';
import ChipsDashboard from './ChipsDashboard.jsx';
import ChipsAccessPanel from './ChipsAccessPanel.jsx';
import ChipsFeatureDiagnostics from './ChipsFeatureDiagnostics.jsx';
import ChipsConfigurationPreview from './ChipsConfigurationPreview.jsx';
import ChipsDisplaySettings from './ChipsDisplaySettings.jsx';

// Integrate inside the existing authenticated merchant shell.
// merchantId MUST originate from the authenticated session.
export default function ChipsMerchantWorkspace({merchantId}){
 const [tab,setTab]=useState('inventory');
 if(!merchantId)return <p role="alert">Merchant session required.</p>;
 return <section aria-label="openTILL Chips workspace">
  <nav aria-label="Chips sections">
   <button type="button" aria-current={tab==='inventory'?'page':undefined}
    onClick={()=>setTab('inventory')}>My Chips</button>
   <button type="button" aria-current={tab==='readiness'?'page':undefined}
    onClick={()=>setTab('readiness')}>Integration readiness</button>
   <button type="button" aria-current={tab==='diagnostics'?'page':undefined}
    onClick={()=>setTab('diagnostics')}>Feature diagnostics</button>
   <button type="button" aria-current={tab==='configuration'?'page':undefined}
    onClick={()=>setTab('configuration')}>Configuration preview</button>
   <button type="button" aria-current={tab==='display-settings'?'page':undefined}
    onClick={()=>setTab('display-settings')}>Display preferences</button>
  </nav>
  {tab==='inventory'
   ?<ChipsDashboard merchantId={merchantId}/>
   :tab==='readiness'
    ?<ChipsAccessPanel merchantId={merchantId}/>
    :tab==='diagnostics'
     ?<ChipsFeatureDiagnostics merchantId={merchantId}/>
     :tab==='configuration'
      ?<ChipsConfigurationPreview merchantId={merchantId}/>
      :<ChipsDisplaySettings merchantId={merchantId}/>} 
 </section>;
}
