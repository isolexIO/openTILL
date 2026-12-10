// Entity mutations already receive a server-side audit entry. A browser must not
// add a second SystemLog write: that entity is intentionally protected.
export async function saveSubscriptionPlan(client,{id,values,plans=[]}){
 const plan_id=String(values.plan_id||'').trim(),name=String(values.name||'').trim();
 if(!plan_id||plan_id.length>100||!name||name.length>160)throw new Error('Enter a plan ID and name within their supported lengths.');
 if(plans.some(p=>p.id!==id&&String(p.plan_id||'').trim().toLowerCase()===plan_id.toLowerCase()))throw new Error('A plan with this Plan ID already exists. Edit that plan or choose a different Plan ID.');
 const data={...values,plan_id,name};
 return id?client.entities.SubscriptionPlan.update(id,data):client.entities.SubscriptionPlan.create(data);
}
