import React from 'react';
import ChipsAdminWorkspace from './ChipsAdminWorkspace.jsx';

// Use as a React Router element inside the existing platform-admin guard.
// Server-side /api/admin/chips/provision still independently checks admin.
export default function ChipsAdminRoute({isPlatformAdmin}){
 if(isPlatformAdmin!==true)return <p role="alert">Administrator access required.</p>;
 return <ChipsAdminWorkspace/>;
}
