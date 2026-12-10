import React from 'react';
import ChipsDashboard from './ChipsDashboard.jsx';

// Use inside the existing authenticated merchant navigation with merchantId
// supplied from the trusted session, not from the URL.
export default function ChipsDashboardLink({merchantId}){
 const [visible,setVisible]=React.useState(false);
 if(!merchantId)return null;
 return <section aria-label="Chips module navigation">
  <button type="button" aria-expanded={visible} onClick={()=>setVisible(v=>!v)}>
   {visible?'Hide Chips':'Manage Chips'}
  </button>
  {visible&&<ChipsDashboard merchantId={merchantId}/>}
 </section>;
}
