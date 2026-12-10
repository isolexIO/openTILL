import {useState} from 'react';
import UserManual from '@/components/support/UserManual';
import {GUIDE_AUDIENCES} from '@/components/support/userGuidePolicy';
export default function UserGuidePage(){
 const [audience,setAudience]=useState('all');
 return <main className="mx-auto max-w-7xl rounded-xl bg-slate-50 text-gray-900 dark:bg-gray-950 dark:text-white p-4 sm:p-6 space-y-5"><div className="flex flex-wrap items-center gap-3 justify-between"><label className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-900 dark:text-white">Guide audience<select className="max-w-full rounded-md border p-2 bg-white text-gray-900" value={audience} onChange={e=>setAudience(e.target.value)}>{GUIDE_AUDIENCES.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><p className="text-sm text-gray-600 dark:text-gray-300">Public help for merchants, customers, ambassadors, builders and drivers. No sign-in needed.</p></div><UserManual audience={audience}/></main>;
}
