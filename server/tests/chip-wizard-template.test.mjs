import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {webcrypto} from 'node:crypto';
import {renderChipWizardTemplate,chipWizardTemplateTools} from '../chip-wizard-template.js';
import {validateWizardHTML} from '../chip-wizard-package.js';

const spec=kind=>({supported:true,kind,name:'Shop helper',short_description:'A practical shop tool.',purpose:'Keep the day organized.',instructions:'Enter your information, then save.',fields:kind==='records'?[{id:'label',label:'Label',type:'text'},{id:'due',label:'Due date',type:'date'},{id:'done',label:'Complete',type:'checkbox'}]:kind==='calculator'?[{id:'amount',label:'Amount',type:'number'},{id:'rate',label:'Percent',type:'number'}]:[],starter_items:kind==='checklist'?['Check entrance']:[],calculation:kind==='calculator'?{operation:'percentage',inputs:['amount','rate']}:null,limitations:['No connection to POS records.'],unsupported_needs:[]});
const helpers=chipWizardTemplateTools();
const copied=value=>JSON.parse(JSON.stringify(value));

test('all four compiled apps satisfy the production static HTML/SDK validator and size bounds',()=>{
  for(const kind of ['checklist','notes','records','calculator']){
    const html=renderChipWizardTemplate(spec(kind));
    const validation=validateWizardHTML(html);
    assert.equal(validation.runtime_checks,'not_run');
    assert.ok(Buffer.byteLength(html)<50000);
    assert.match(html,/sandbox|openTILLChip\.connect/);
  }
});
test('untrusted labels and script terminators remain inert data; invalid specs fail closed',()=>{
  const input={...spec('notes'),name:'</script><img src=x onerror=alert(1)>',purpose:'Quotes " & < > \u2028 \u2029'};
  const html=renderChipWizardTemplate(input);
  assert.equal((html.match(/<\/script>/g)||[]).length,2);
  assert.ok(html.includes('\\u003c/script\\u003e'));
  assert.doesNotThrow(()=>validateWizardHTML(html));
  for(const change of [{kind:'custom'},{supported:false},{fields:[{id:'constructor',label:'Oops',type:'text'}]},{extra:'ignored'}])assert.throws(()=>renderChipWizardTemplate({...spec('records'),...change}));
  assert.throws(()=>renderChipWizardTemplate({...spec('calculator'),calculation:{operation:'sum',inputs:['amount','amount']}}));
  assert.throws(()=>renderChipWizardTemplate({...spec('calculator'),fields:[...spec('calculator').fields,{id:'unused',label:'Unused',type:'number'}]}));
});
test('calculator implements bounded arithmetic without evaluation and refuses invalid input',()=>{
  const values={a:20,b:5};
  for(const [operation,expected]of [['sum',25],['subtract',15],['multiply',100],['divide',4],['percentage',1]])assert.equal(helpers.calculate({operation,inputs:['a','b']},values),expected);
  assert.throws(()=>helpers.calculate({operation:'divide',inputs:['a','b']},{a:1,b:0}),/zero/);
  assert.throws(()=>helpers.calculate({operation:'code',inputs:['a','b']},values),/Unsupported/);
  const fields=[{id:'n',label:'Number',type:'number'}];
  for(const n of ['',null,{},'1e3','Infinity',Infinity,'12x'])assert.throws(()=>helpers.record(fields,{n}));
  assert.equal(helpers.record(fields,{n:'-0.25'}).n,-.25);
});
test('record validation rejects invalid dates, missing fields and unapproved options',()=>{
  const fields=[{id:'day',label:'Day',type:'date'},{id:'choice',label:'Choice',type:'select',options:['One','Two']},{id:'ok',label:'OK',type:'checkbox'}];
  assert.deepEqual(helpers.record(fields,{day:'2028-02-29',choice:'One',ok:false}),{day:'2028-02-29',choice:'One',ok:false});
  for(const day of ['2027-02-29','2028-02-30','2028-13-01','tomorrow',''])assert.throws(()=>helpers.record(fields,{day,choice:'One',ok:false}),/valid date/);
  assert.throws(()=>helpers.record(fields,{day:'2028-02-29',choice:'Three',ok:false}));
  assert.throws(()=>helpers.record(fields,{day:'2028-02-29',choice:'One'}));
});
test('storage merge preserves sibling fields, uses UTF-8 byte limit and rejects incompatible saved state',()=>{
  const state=helpers.data(spec('checklist'),undefined),original={other:{value:'kept'}};
  assert.deepEqual(helpers.merged(original,state).other,original.other);
  assert.equal(Object.hasOwn(original,'chip_wizard_app'),false);
  assert.throws(()=>helpers.merged({other:'🙂'.repeat(17000)},state),/64 KB/);
  assert.throws(()=>helpers.data(spec('checklist'),{version:1,kind:'notes',items:[]}),/incompatible/);
  assert.throws(()=>helpers.data(spec('notes'),{version:1,kind:'notes',items:Array.from({length:201},(_,i)=>({id:'a'+i,title:'x',body:'x'}))}),/200/);
});

// This harness runs our trusted template engine, not arbitrary model-produced code.
async function runtime(input,{stored={},delayConnect=false}={}){
  let data=copied(stored),writes=[],failure=null,connectResolve;
  const elements=[];
  class Element {
    constructor(tag){this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this.events={};this.value='';this.checked=false;this.disabled=false;this.hidden=false;this.textContent='';elements.push(this);}
    append(...children){this.children.push(...children);}
    prepend(...children){this.children.unshift(...children);}
    replaceChildren(...children){this.children=children;}
    setAttribute(key,value){this.attributes[key]=value;}
    addEventListener(type,callback){this.events[type]=callback;}
    focus(){document.activeElement=this;}
    querySelector(){return walk(this).find(node=>['input','textarea','select'].includes(node.tagName));}
    async fire(type){if(this.disabled&&type==='click')throw new Error('Disabled UI');return this.events[type]?.();}
  }
  const walk=root=>[root,...root.children.flatMap(walk)];
  const root=new Element('main'),fixed={};
  for(const id of ['editor','entries','status','save','reload','reload-confirm','changes','discard','keep','title','purpose','instructions','limitations']){const el=new Element(['save','reload','discard','keep'].includes(id)?'button':'section');el.id=id;fixed[id]=el;root.append(el);}
  const document={activeElement:null,createElement:tag=>new Element(tag),getElementById:id=>walk(root).find(node=>node.id===id),querySelectorAll:()=>walk(root).filter(node=>Object.hasOwn(node.dataset,'work'))};
  const client={getStorage:async()=>copied(data),setStorage:async value=>{writes.push(copied(value));if(failure)throw failure;data=copied(value);return copied(data);}};
  const openTILLChip={connect:()=>delayConnect?new Promise(resolve=>{connectResolve=()=>resolve(client);}):Promise.resolve(client)};
  const html=renderChipWizardTemplate(input),source=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1];
  runInNewContext(source,{document,openTILLChip,crypto:webcrypto,TextEncoder,console},{timeout:1000});
  const flush=async()=>{await new Promise(resolve=>setImmediate(resolve));};
  await flush();
  const byText=(label)=>walk(root).find(el=>el.tagName==='button'&&el.textContent===label);
  const fill=async(id,value)=>{const el=document.getElementById('field-'+id);assert.ok(el,'field '+id);if(el.type==='checkbox')el.checked=value;else el.value=value;await el.fire('input');};
  return {fixed,document,byText,fill,flush,writes,get data(){return data;},setData:value=>{data=copied(value);},failSave:error=>{failure=error;},connect:async()=>{connectResolve();await flush();}};
}
test('controls wait for connection; checklist changes save explicitly and conflicts require confirmed reload',async()=>{
  const app=await runtime(spec('checklist'),{stored:{other:'preserved'},delayConnect:true});
  assert.equal(app.byText('Add task').disabled,true);assert.equal(app.fixed.save.disabled,true);
  await app.connect();assert.equal(app.byText('Add task').disabled,false);
  await app.fill('text','Lock up');await app.byText('Add task').fire('click');assert.equal(app.writes.length,0);
  await app.fixed.save.fire('click');assert.equal(app.writes.length,1);assert.equal(app.data.other,'preserved');assert.equal(app.data.chip_wizard_app.items.length,2);
  await app.fill('text','Count drawers');await app.byText('Add task').fire('click');app.failSave(new Error('Storage revision conflict'));
  await app.fixed.save.fire('click');assert.equal(app.fixed.save.disabled,true);assert.match(app.fixed.status.textContent,/Reload saved data before saving again/);
  await app.fixed.reload.fire('click');assert.equal(app.fixed['reload-confirm'].hidden,false);assert.equal(app.data.chip_wizard_app.items.length,2);
  await app.fixed.discard.fire('click');assert.equal(app.fixed['reload-confirm'].hidden,true);assert.equal(app.byText('Add task').disabled,false);assert.equal(app.fixed.save.disabled,true);
});
test('notes create, update and remove locally without implicit persistence',async()=>{
  const app=await runtime(spec('notes'));await app.fill('title','Morning');await app.fill('body','Call supplier');await app.byText('Add note').fire('click');
  await app.byText('Edit').fire('click');await app.fill('body','Call supplier at noon');await app.byText('Update entry').fire('click');
  await app.fixed.save.fire('click');assert.equal(app.data.chip_wizard_app.items[0].body,'Call supplier at noon');
  await app.byText('Remove').fire('click');assert.equal(app.data.chip_wizard_app.items.length,1);await app.fixed.save.fire('click');assert.equal(app.data.chip_wizard_app.items.length,0);
});
test('records retain invalid editor values, then save validated fields and unchecked checkbox',async()=>{
  const app=await runtime(spec('records'));await app.fill('label','Inspect');await app.fill('due','2027-02-29');await app.byText('Add record').fire('click');
  assert.match(app.fixed.status.textContent,/valid date/);assert.equal(app.document.getElementById('field-label').value,'Inspect');assert.equal(app.writes.length,0);
  await app.fill('due','2028-02-29');await app.byText('Add record').fire('click');await app.fixed.save.fire('click');
  assert.deepEqual(app.data.chip_wizard_app.items[0].values,{label:'Inspect',due:'2028-02-29',done:false});
});
test('calculator applies inputs, saves and restores the same result without persisting a stale result',async()=>{
  const app=await runtime(spec('calculator'));await app.fill('amount','250');await app.fill('rate','10');await app.byText('Calculate').fire('click');
  assert.equal(app.writes.length,0);await app.fixed.save.fire('click');assert.deepEqual(app.data.chip_wizard_app.values,{amount:250,rate:10});assert.equal(Object.hasOwn(app.data.chip_wizard_app,'result'),false);
  const reopened=await runtime(spec('calculator'),{stored:app.data});assert.equal(reopened.document.getElementById('field-amount').value,250);
  assert.equal(reopened.fixed.entries.children.find(el=>el.tagName==='output').textContent,'25');
});
test('incompatible saved app data disables editing and never overwrites existing data',async()=>{
  const app=await runtime(spec('notes'),{stored:{chip_wizard_app:{version:2,kind:'records',items:[]}}});
  assert.equal(app.byText('Add note').disabled,true);assert.equal(app.fixed.save.disabled,true);assert.match(app.fixed.status.textContent,/not been overwritten/);assert.equal(app.writes.length,0);
});
