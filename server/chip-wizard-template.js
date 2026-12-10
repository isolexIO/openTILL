// Trusted starter-app compiler. The model supplies bounded workflow data, never executable code.
export function chipWizardTemplateTools() {
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const text = (value, max, label) => {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new Error(label + ' is required and must be at most ' + max + ' characters.');
    return value.trim();
  };
  function record(fields, values) {
    if (!object(values) || Object.keys(values).some(key => !fields.some(field => field.id === key))) throw new Error('The saved fields do not match this app.');
    const result = {};
    for (const field of fields) {
      const value = values[field.id];
      if (field.type === 'checkbox') {
        if (typeof value !== 'boolean') throw new Error(field.label + ' must be checked or unchecked.');
        result[field.id] = value;
      } else if (field.type === 'number') {
        if ((typeof value !== 'number' && (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim()))) || String(value).trim() === '') throw new Error('Enter a valid number for ' + field.label + '.');
        const number = Number(value);
        if (!Number.isFinite(number) || Math.abs(number) > 1e12) throw new Error(field.label + ' must be a finite number between -1 trillion and 1 trillion.');
        result[field.id] = number;
      } else if (field.type === 'date') {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value + 'T00:00:00Z')) || new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) !== value) throw new Error('Enter a valid date for ' + field.label + '.');
        result[field.id] = value;
      } else if (field.type === 'select') {
        if (typeof value !== 'string' || !field.options.includes(value)) throw new Error('Choose an option for ' + field.label + '.');
        result[field.id] = value;
      } else result[field.id] = text(value, field.type === 'textarea' ? 4000 : 300, field.label);
    }
    return result;
  }
  function calculate(calculation, values) {
    const numbers = calculation.inputs.map(id => values[id]);
    if (numbers.some(value => typeof value !== 'number' || !Number.isFinite(value))) throw new Error('Enter all calculator numbers first.');
    let result;
    if (calculation.operation === 'sum') result = numbers.reduce((total, value) => total + value, 0);
    else if (calculation.operation === 'multiply') result = numbers.reduce((total, value) => total * value, 1);
    else if (calculation.operation === 'subtract') result = numbers[0] - numbers[1];
    else if (calculation.operation === 'divide') { if (numbers[1] === 0) throw new Error('Cannot divide by zero. Change the second number.'); result = numbers[0] / numbers[1]; }
    else if (calculation.operation === 'percentage') result = numbers[0] * numbers[1] / 100;
    else throw new Error('Unsupported calculation.');
    if (!Number.isFinite(result) || Math.abs(result) > 1e15) throw new Error('The result is too large. Use smaller numbers.');
    return result;
  }
  function data(spec, saved) {
    if (saved === undefined) return spec.kind === 'calculator' ? {version:1, kind:spec.kind, values:{}} : {version:1, kind:spec.kind, items:spec.kind === 'checklist' ? spec.starter_items.map((value,index) => ({id:'starter-' + index,text:value,done:false})) : []};
    if (!object(saved) || saved.version !== 1 || saved.kind !== spec.kind) throw new Error('The saved app data is incompatible. It has not been overwritten.');
    if (spec.kind === 'calculator') {
      if (!object(saved.values)) throw new Error('The saved calculator data is invalid.');
      const values = Object.keys(saved.values).length ? record(spec.fields,saved.values) : {};
      if (Object.keys(values).length) calculate(spec.calculation, values);
      return {version:1,kind:spec.kind,values};
    }
    if (!Array.isArray(saved.items) || saved.items.length > 200) throw new Error('This app supports up to 200 saved entries.');
    const seen = new Set();
    const items = saved.items.map(item => {
      if (!object(item) || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id) || seen.has(item.id)) throw new Error('The saved entries are invalid.');
      seen.add(item.id);
      if (spec.kind === 'checklist') {
        if (typeof item.done !== 'boolean') throw new Error('The saved completion state is invalid.');
        return {id:item.id,text:text(item.text,160,'Task'),done:item.done};
      }
      if (spec.kind === 'notes') return {id:item.id,title:text(item.title,160,'Title'),body:text(item.body,4000,'Note')};
      return {id:item.id,values:record(spec.fields,item.values)};
    });
    return {version:1,kind:spec.kind,items};
  }
  function merged(stored, value) {
    if (!object(stored)) throw new Error('The saved storage object is invalid.');
    const next = {...stored,chip_wizard_app:value};
    const json = JSON.stringify(next);
    if (new TextEncoder().encode(json).byteLength > 65536) throw new Error('This Chip has reached its 64 KB storage limit. Remove or shorten entries before saving.');
    return JSON.parse(json);
  }
  return {record,calculate,data,merged};
}

function validateSpec(spec) {
  const str=(value,max)=>typeof value==='string'&&value.trim().length>0&&value.length<=max;
  const plain=value=>value&&typeof value==='object'&&!Array.isArray(value);
  const allowed=['supported','kind','name','short_description','purpose','instructions','fields','starter_items','calculation','limitations','unsupported_needs'];
  if (!plain(spec)||Object.keys(spec).some(key=>!allowed.includes(key))||spec.supported!==true||!['checklist','notes','records','calculator'].includes(spec.kind)||!str(spec.name,120)||!str(spec.short_description,100)||!str(spec.purpose,600)||!str(spec.instructions,600)||!Array.isArray(spec.fields)||spec.fields.length>6||!Array.isArray(spec.starter_items)||spec.starter_items.length>6||spec.starter_items.some(item=>!str(item,100))||!Array.isArray(spec.limitations)||spec.limitations.length>6||spec.limitations.some(item=>!str(item,300))||!Array.isArray(spec.unsupported_needs)||spec.unsupported_needs.length) throw new Error('Invalid starter-app specification.');
  const ids=new Set();
  for(const field of spec.fields){
    if(!plain(field)||Object.keys(field).some(key=>!['id','label','type','options'].includes(key))||typeof field.id!=='string'||!/^[a-z][a-z0-9_]{0,23}$/.test(field.id)||['constructor','prototype'].includes(field.id)||ids.has(field.id)||!str(field.label,60)||!['text','textarea','number','date','select','checkbox'].includes(field.type))throw new Error('Invalid starter-app field.');
    ids.add(field.id);
    if(field.type==='select'){if(!Array.isArray(field.options)||field.options.length<2||field.options.length>8||field.options.some(option=>!str(option,60))||new Set(field.options).size!==field.options.length)throw new Error('Invalid select options.');}
    else if(field.options!==undefined)throw new Error('Only select fields accept options.');
  }
  if(['checklist','notes'].includes(spec.kind)&&spec.fields.length||spec.kind!=='checklist'&&spec.starter_items.length||spec.kind==='records'&&!spec.fields.length)throw new Error('Fields do not match the starter-app type.');
  if(spec.kind==='calculator'){
    const calc=spec.calculation;
    if(spec.fields.length<2||spec.fields.some(field=>field.type!=='number')||!plain(calc)||Object.keys(calc).some(key=>!['operation','inputs'].includes(key))||!['sum','subtract','multiply','divide','percentage'].includes(calc.operation)||!Array.isArray(calc.inputs)||calc.inputs.length<2||calc.inputs.length>6||calc.inputs.some(id=>!ids.has(id))||new Set(calc.inputs).size!==calc.inputs.length||calc.inputs.length!==spec.fields.length||['subtract','divide','percentage'].includes(calc.operation)&&calc.inputs.length!==2)throw new Error('Invalid calculator operation or inputs.');
  }else if(spec.calculation!==null)throw new Error('Only calculators accept a calculation.');
  return JSON.parse(JSON.stringify(spec));
}

function starterRuntime(spec, tools) {
  'use strict';
  const byId=id=>document.getElementById(id);
  const editor=byId('editor'),entries=byId('entries'),status=byId('status'),save=byId('save'),reload=byId('reload'),confirm=byId('reload-confirm');
  let client=null,stored={},model=null,busy=true,blocked=false,dirty=false,formDirty=false,editing=null,buffer={};
  const node=(tag,text,className)=>{const item=document.createElement(tag);if(text!==undefined)item.textContent=text;if(className)item.className=className;return item;};
  const say=(message,error=false)=>{status.textContent=message;status.className=error?'notice error':'notice';status.setAttribute('role',error?'alert':'status');};
  const actionable=()=>!!client&&!!model&&!busy&&!blocked;
  function controls(){document.querySelectorAll('[data-work]').forEach(control=>{control.disabled=!actionable();});save.disabled=!actionable()||!dirty;reload.disabled=busy;byId('changes').textContent=dirty||formDirty?'Unsaved changes':'Saved data';}
  function button(label,handler,secondary=false){const value=node('button',label,secondary?'button secondary':'button');value.type='button';value.dataset.work='';value.addEventListener('click',handler);return value;}
  function resetBuffer(){editing=null;formDirty=false;buffer={};if(spec.kind==='calculator'&&model)buffer={...model.values};}
  function fieldControl(field){
    const wrap=node('label',undefined,'field'),caption=node('span',field.label);wrap.append(caption);
    let input;
    if(field.type==='select'){input=node('select');const blank=node('option','Choose an option');blank.value='';input.append(blank);field.options.forEach(value=>{const option=node('option',value);option.value=value;input.append(option);});}
    else if(field.type==='textarea')input=node('textarea');
    else {input=node('input');input.type=field.type==='checkbox'?'checkbox':field.type==='date'?'date':'text';if(field.type==='number')input.inputMode='decimal';}
    input.dataset.work='';input.id='field-'+field.id;input.name=field.id;input.setAttribute('aria-label',field.label);
    if(field.type==='checkbox')input.checked=buffer[field.id]===true;
    else {input.value=buffer[field.id]??'';if(field.type==='text'||field.type==='textarea')input.maxLength=field.type==='textarea'?4000:300;input.required=true;}
    input.addEventListener('input',()=>{buffer[field.id]=field.type==='checkbox'?input.checked:input.value;formDirty=true;controls();});
    if(field.type==='checkbox'){wrap.className='field checkbox';wrap.prepend(input);}else wrap.append(input);
    return wrap;
  }
  function commit(){
    try{
      if(!actionable())return;
      if(spec.kind==='calculator'){
        const values=tools.record(spec.fields,buffer);tools.calculate(spec.calculation,values);model={...model,values};
      }else{
        if(!editing&&model.items.length>=200)throw new Error('This app supports up to 200 entries. Remove an entry first.');
        const id=editing||crypto.randomUUID();let item;
        if(spec.kind==='checklist'){
          const value=typeof buffer.text==='string'?buffer.text.trim():'';if(!value||value.length>160)throw new Error('Enter a task of 1 to 160 characters.');
          item={id,text:value,done:editing?model.items.find(entry=>entry.id===editing).done:false};
        }else if(spec.kind==='notes'){
          const title=typeof buffer.title==='string'?buffer.title.trim():'',body=typeof buffer.body==='string'?buffer.body.trim():'';
          if(!title||title.length>160||!body||body.length>4000)throw new Error('Enter a title (up to 160 characters) and note (up to 4000 characters).');
          item={id,title,body};
        }else item={id,values:tools.record(spec.fields,Object.fromEntries(spec.fields.map(field=>[field.id,field.type==='checkbox'?buffer[field.id]===true:buffer[field.id]])))};
        model={...model,items:editing?model.items.map(entry=>entry.id===editing?item:entry):[...model.items,item]};
      }
      dirty=true;resetBuffer();render();say('Changes are ready. Choose Save changes to keep them.');
    }catch(error){say(error.message,true);status.focus();}
  }
  function render(){
    editor.replaceChildren();entries.replaceChildren();
    const title=spec.kind==='calculator'?'Your numbers':editing?'Edit entry':spec.kind==='checklist'?'Add a task':spec.kind==='notes'?'Write a note':'Add a record';
    editor.append(node('h2',title));
    let fields=spec.fields;
    if(spec.kind==='checklist')fields=[{id:'text',label:'Task',type:'text'}];
    if(spec.kind==='notes')fields=[{id:'title',label:'Title',type:'text'},{id:'body',label:'Note',type:'textarea'}];
    fields.forEach(field=>editor.append(fieldControl(field)));
    const actions=node('div',undefined,'actions');actions.append(button(spec.kind==='calculator'?'Calculate':editing?'Update entry':spec.kind==='checklist'?'Add task':spec.kind==='notes'?'Add note':'Add record',commit));
    actions.append(button('Clear editor',()=>{resetBuffer();render();say('Editor cleared. Applied entries are unchanged.');},true));
    editor.append(actions,node('p','Editing is temporary until you save. All fields are required; checkboxes can be unchecked.','hint'));
    if(spec.kind==='calculator'){
      entries.append(node('h2','Result'));
      if(model&&Object.keys(model.values).length){const value=tools.calculate(spec.calculation,model.values);const output=node('output',String(Number(value.toPrecision(12))),'result');output.setAttribute('aria-live','polite');entries.append(output,node('p','Calculated from the last applied numbers. Save changes to retain these inputs.','hint'));}
      else entries.append(node('p','Enter your numbers and choose Calculate.','empty'));
      const labels=spec.calculation.inputs.map(id=>spec.fields.find(field=>field.id===id).label),symbols={sum:' + ',subtract:' − ',multiply:' × ',divide:' ÷ ',percentage:' × '};
      entries.append(node('p',labels.join(symbols[spec.calculation.operation])+(spec.calculation.operation==='percentage'?' ÷ 100':''),'formula'));
    }else{
      const items=model?.items||[];entries.append(node('h2',spec.kind==='checklist'?'Your checklist':spec.kind==='notes'?'Your notes':'Your records'));
      if(spec.kind==='checklist'){
        const count=items.filter(item=>item.done).length;entries.append(node('p',count+' of '+items.length+' tasks complete','summary'));
        if(items.length)entries.append(button('Reset completion',()=>{model={...model,items:model.items.map(item=>({...item,done:false}))};dirty=true;render();say('Completion reset locally. Save changes to keep it.');},true));
      }
      if(!items.length)entries.append(node('p','Nothing here yet. Add your first entry to get started.','empty'));
      for(const item of items){
        const card=node('article',undefined,'entry');
        if(spec.kind==='checklist'){
          const label=node('label',undefined,'task'),check=node('input');check.type='checkbox';check.checked=item.done;check.dataset.work='';check.addEventListener('change',()=>{model={...model,items:model.items.map(entry=>entry.id===item.id?{...entry,done:check.checked}:entry)};dirty=true;render();say('Completion updated locally. Save changes to keep it.');});label.append(check,node('span',item.text));card.append(label);
        }else if(spec.kind==='notes')card.append(node('h3',item.title),node('p',item.body,'note-body'));
        else {const list=node('dl',undefined,'record');spec.fields.forEach(field=>{list.append(node('dt',field.label),node('dd',typeof item.values[field.id]==='boolean'?(item.values[field.id]?'Yes':'No'):String(item.values[field.id])));});card.append(list);}
        const actions=node('div',undefined,'actions compact');actions.append(button('Edit',()=>{editing=item.id;buffer=spec.kind==='checklist'?{text:item.text}:spec.kind==='notes'?{title:item.title,body:item.body}:{...item.values};formDirty=false;render();editor.querySelector('input,textarea,select')?.focus();},true));
        actions.append(button('Remove',()=>{model={...model,items:model.items.filter(entry=>entry.id!==item.id)};if(editing===item.id)resetBuffer();dirty=true;render();say('Entry removed locally. Save to keep this change, or reload to restore saved data.');},true));card.append(actions);entries.append(card);
      }
    }
    controls();
  }
  async function load(){
    busy=true;confirm.hidden=true;controls();say('Connecting and loading saved data…');
    try{if(!client)client=await openTILLChip.connect();const result=await client.getStorage();const next=tools.data(spec,result.chip_wizard_app);stored=result;model=next;blocked=false;dirty=false;resetBuffer();render();say('Connected. Your entries stay in this Chip. Changes are saved only when you choose Save changes.');}
    catch(error){blocked=true;say('Could not load this Chip: '+error.message+' Use Reload saved data to retry. Existing data has not been overwritten.',true);}
    finally{busy=false;controls();}
  }
  async function persist(){
    if(!actionable()||!dirty)return;
    if(formDirty){say('Apply the entries still in the editor before saving, or clear the editor to keep only the changes below.',true);status.focus();return;}
    let next;
    try{next=tools.merged(stored,tools.data(spec,model));}catch(error){say(error.message,true);status.focus();return;}
    busy=true;controls();say('Saving changes…');
    try{const result=await client.setStorage(next);const saved=tools.data(spec,result.chip_wizard_app);stored=result;model=saved;dirty=false;resetBuffer();render();say('Changes saved.');}
    catch(error){blocked=true;say('Save could not be confirmed: '+error.message+' Reload saved data before saving again. Your unsaved changes remain visible until you choose to discard them.',true);status.focus();}
    finally{busy=false;controls();}
  }
  byId('title').textContent=spec.name;byId('purpose').textContent=spec.purpose;byId('instructions').textContent=spec.instructions;
  const limitations=byId('limitations');spec.limitations.forEach(value=>limitations.append(node('li',value)));
  save.addEventListener('click',persist);
  reload.addEventListener('click',()=>{if(dirty||formDirty){confirm.hidden=false;byId('discard').focus();}else load();});
  byId('discard').addEventListener('click',load);byId('keep').addEventListener('click',()=>{confirm.hidden=true;reload.focus();});
  render();load();
}

const safeJSON=value=>JSON.stringify(value).replace(/[<>&\u2028\u2029]/g,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
const escapeHTML=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
export function renderChipWizardTemplate(value) {
  const spec=validateSpec(value);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHTML(spec.name)}</title><style>
  *{box-sizing:border-box}body{margin:0;background:#f4f7fc;color:#162842;font:16px/1.5 system-ui,-apple-system,sans-serif}button,input,textarea,select{font:inherit}button{cursor:pointer}button:disabled{cursor:not-allowed;opacity:.48}button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible,[tabindex]:focus{outline:3px solid #6c59d9;outline-offset:3px}main{max-width:1160px;margin:auto;padding:24px}.hero{padding:28px;border:1px solid #dbe3f3;border-radius:24px;background:linear-gradient(125deg,#e4edff,#f1eaff 65%,#fff1e7)}.eyebrow{font-size:12px;letter-spacing:.14em;font-weight:800;text-transform:uppercase;color:#4e53a4}h1{font-size:clamp(26px,4vw,38px);line-height:1.15;margin:10px 0 14px;overflow-wrap:anywhere}h2{font-size:21px;margin:0 0 20px}h3{font-size:18px;margin:0 0 8px}.hero p{max-width:800px;margin:8px 0;white-space:pre-wrap}.toolbar{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:22px 0 16px}.toolbar .hint{margin-right:auto}.button{border:1px solid #3454be;border-radius:12px;background:#3454be;color:white;font-weight:650;padding:11px 16px;min-height:44px;white-space:normal}.secondary{color:#294071;background:white;border-color:#ced7e9}.notice{padding:15px 18px;background:#edf3ff;border:1px solid #cfdcf6;border-radius:14px;overflow-wrap:anywhere;white-space:pre-wrap}.error{background:#fff0ed;border-color:#e9b2aa;color:#812e27}.layout{display:grid;grid-template-columns:minmax(260px,.85fr) minmax(0,1.15fr);gap:22px;margin:22px 0}.panel{padding:24px;background:white;border:1px solid #dfe5ef;border-radius:20px;min-width:0}.field{display:flex;flex-direction:column;gap:7px;margin-bottom:16px;font-size:14px;font-weight:650}.field input:not([type=checkbox]),textarea,select{width:100%;min-width:0;border:1px solid #b9c7dd;border-radius:10px;padding:11px 12px;background:#fff;color:#162842}textarea{min-height:130px;resize:vertical}.checkbox,.task{display:flex;flex-direction:row;align-items:flex-start;gap:12px}.checkbox input,.task input{width:20px;height:20px;flex:none;accent-color:#3454be}.actions{display:flex;gap:9px;flex-wrap:wrap}.compact{margin-top:16px}.compact .button{padding:7px 13px;min-height:40px;font-size:14px}.hint{font-size:13px;color:#586b86;font-weight:400}.entry{margin:16px 0 0;padding:19px;border:1px solid #e0e6ef;border-radius:14px;background:#fbfcff;overflow-wrap:anywhere}.task{font-weight:600}.note-body{white-space:pre-wrap;margin:0}.record{margin:0;display:grid;grid-template-columns:minmax(90px,.6fr) minmax(0,1fr);gap:8px 14px}.record dt{font-size:13px;color:#586b86}.record dd{margin:0;white-space:pre-wrap}.empty{padding:24px 16px;color:#586b86;text-align:center;border:1px dashed #b9c7dd;border-radius:14px}.result{display:block;font-size:clamp(30px,6vw,52px);line-height:1.2;color:#3454be;font-weight:750;overflow-wrap:anywhere}.formula{padding:15px;background:#f2f4fc;border-radius:12px;overflow-wrap:anywhere}.summary{color:#435a7c}.confirm{margin:16px 0;padding:18px;border:1px solid #d8b872;border-radius:14px;background:#fff9e9}.confirm p{margin-top:0}.foot{color:#586b86;font-size:13px}.foot li{margin:7px 0}#changes{display:block;font-size:13px;color:#586b86}.panel p,.panel li{overflow-wrap:anywhere}[hidden]{display:none!important}@media(max-width:700px){main{padding:14px}.hero,.panel{padding:20px;border-radius:18px}.layout{grid-template-columns:minmax(0,1fr);gap:16px}.toolbar .hint{width:100%}.toolbar .button{flex:1;min-width:130px}.record{grid-template-columns:minmax(80px,.6fr) minmax(0,1fr)}}
  </style></head><body><main><header class="hero"><span class="eyebrow">Your Chip workspace</span><h1 id="title"></h1><p id="purpose"></p><p id="instructions"></p></header><div class="toolbar"><div class="hint">Private to this merchant and Chip<span id="changes">Loading saved data</span></div><button id="save" class="button" type="button" disabled>Save changes</button><button id="reload" class="button secondary" type="button" disabled>Reload saved data</button></div><div id="status" class="notice" role="status" aria-live="polite" tabindex="-1">Connecting to openTILL…</div><section id="reload-confirm" class="confirm" hidden aria-label="Confirm reload"><p>Reload the saved version? This discards all unsaved entries and editor changes currently on this page.</p><div class="actions"><button id="discard" class="button" type="button">Discard changes and reload</button><button id="keep" class="button secondary" type="button">Keep editing</button></div></section><div class="layout"><section id="editor" class="panel" aria-label="Entry editor"></section><section id="entries" class="panel" aria-label="Entries and results"></section></div><footer class="foot"><p>Standalone app · 64 KB shared storage limit · Changes are not saved automatically.</p><ul id="limitations"></ul></footer></main><script src="https://main.opentill.io/chip-sdk/v1.js" crossorigin="anonymous"></script><script>(${starterRuntime.toString()})(${safeJSON(spec)},(${chipWizardTemplateTools.toString()})());</script></body></html>`;
}
