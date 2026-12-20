import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

export function RateInputs({form,setForm}){
 return <div className="grid gap-4 sm:grid-cols-3">
  {[
   ['residual_percent','Net residual share (%)','100'],
   ['upfront_bonus_usd','Upfront bonus (USD)','1000000'],
   ['upfront_bonus_duc','Additional bonus (DUC)','1000000000']
  ].map(([key,label,max])=><label key={key} className="block text-sm font-medium">{label}
    <Input type="number" inputMode="decimal" className="mt-1 tabular-nums" min="0" max={max} step="0.01" required value={form[key]}
     onChange={e=>{const value=e.target.value;setForm(f=>({...f,[key]:value}));}}/>
   </label>)}
 </div>;
}
export default function NorthDefaultCommission({form,name,setForm,onSave,busy}){
 return <form onSubmit={e=>{e.preventDefault();onSave();}} className="rounded-xl border border-blue-300 bg-blue-50 p-4 text-slate-900 dark:border-blue-700 dark:bg-blue-950 dark:text-white sm:p-5" aria-label="Default card commissions">
  <fieldset disabled={busy} className="space-y-4 disabled:opacity-60">
   <h3 className="text-lg font-bold">{name} · Default offer</h3>
   <p className="text-sm">Residuals use the agency’s verified net amount. USD bonuses settle in USDC. DUC bonuses are separate. Enter zero for a component you don’t offer.</p>
   <RateInputs form={form} setForm={setForm}/>
   <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-4" checked={form.enabled} onChange={e=>{const enabled=e.target.checked;setForm(f=>({...f,enabled}));}}/>Publish the {name} recruitment offer and enable it for ambassadors using the default</label>
   <p className="text-xs">Changes apply to future reviews only. Individual agreements, approved earnings and other gateways stay unchanged. Saving does not send a payment.</p>
   <Button type="submit" disabled={busy}>Save {name} default</Button>
  </fieldset>
 </form>;
}
