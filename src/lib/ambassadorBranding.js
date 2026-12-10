export function publicWebUrl(value,{relative=false}={}){
  if(typeof value!=='string'||!value.trim()||/[\r\n\0]/.test(value))return '';
  const text=value.trim();
  if(relative&&/^\/(?!\/)/.test(text)&&!text.includes('\\'))return text;
  try{
    const url=new URL(/^[a-z][a-z\d+.-]*:/i.test(text)?text:'https://'+text);
    return url.protocol==='https:'&&!url.username&&!url.password?url.href:'';
  }catch{return '';}
}
export function ambassadorBranding(ambassador){
  const a=ambassador||{};
  const color=typeof a.primary_color==='string'&&/^#[a-f\d]{6}$/i.test(a.primary_color)?a.primary_color:'#0284c7';
  const email=typeof a.contact_email==='string'&&/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(a.contact_email)&&!/[?&#]/.test(a.contact_email)?a.contact_email:'';
  const phone=typeof a.contact_phone==='string'&&/^[+\d().\s-]{3,40}$/.test(a.contact_phone)?a.contact_phone:'';
  return {name:typeof a.name==='string'?a.name:'Ambassador',logo:publicWebUrl(a.logo_url,{relative:true}),website:publicWebUrl(a.domain),email,phone,phoneHref:phone?'tel:'+phone.replace(/[^+\d]/g,''):'',color};
}
