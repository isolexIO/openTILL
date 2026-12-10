import React,{useState} from 'react';
import ChipsProvisioningPanel from './ChipsProvisioningPanel.jsx';

// Mount ONLY in the existing platform-admin layout after role validation.
// The backend independently checks the platform administrator role.
export default function ChipsAdminWorkspace(){
 const [show,setShow]=useState(false);
 return <section aria-label="Platform Chips administration">
  <h1>Chips administration</h1>
  <p>Manual entitlement changes do not mint Chips, transfer DUC or activate integrations.</p>
  <button type="button" aria-expanded={show} onClick={()=>setShow(s=>!s)}>
   {show?'Close provisioning':'Open provisioning'}
  </button>
  {show&&<ChipsProvisioningPanel/>}
 </section>;
}
