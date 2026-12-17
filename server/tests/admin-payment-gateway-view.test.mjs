import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {getCardGateways} from '../card-gateways.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
globalThis.__adminGatewayView={calls:[],invalidations:[],query:null};
const built=await build({entryPoints:[path.join(root,'src/components/superadmin/CardGatewayManager.jsx')],bundle:true,format:'esm',platform:'node',write:false,jsx:'automatic',logLevel:'silent',plugins:[{name:'admin-gateway-render-harness',setup(builder){
 builder.onResolve({filter:/^\.\/CardPointeAdminSetup$/},args=>({path:args.path,namespace:'harness'}));
 builder.onResolve({filter:/^(react(?:\/jsx-runtime)?|@tanstack\/react-query|@\/)/},args=>({path:args.path,namespace:'harness'}));
 builder.onLoad({filter:/.*/,namespace:'harness'},args=>{
  let contents;
  if(args.path==='react')contents='export const useState=value=>[value,()=>{}];';
  else if(args.path==='react/jsx-runtime')contents="export const jsx=(type,props)=>({type,props});export const jsxs=jsx;";
  else if(args.path==='@tanstack/react-query')contents='export const useQuery=()=>globalThis.__adminGatewayView.query;export const useQueryClient=()=>({invalidateQueries:async value=>globalThis.__adminGatewayView.invalidations.push(value.queryKey)});';
  else if(args.path.includes('openTILLClient'))contents='export const openTILL={functions:{invoke:async(name,body)=>{globalThis.__adminGatewayView.calls.push({name,body});return {data:{success:true}};}}};';
  else if(args.path.endsWith('CardApplications'))contents='export const useCardApplications=()=>({data:{applications:[],has_more:false}});export const statusLabel=value=>value;';
  else if(args.path.endsWith('CardApplicationForm'))contents="export const cardButton='',cardPanel='',paymentError=error=>error.message;";
  else if(args.path.endsWith('CardPointeAdminSetup'))contents='export default function CardPointeAdminSetup(){return null;}';
  else throw Error('Unexpected component dependency: '+args.path);
  return {contents,loader:'js'};
 });
}}]});
const {default:CardGatewayManager}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
function nodes(node){if(Array.isArray(node))return node.flatMap(nodes);if(!node||typeof node!=='object')return [];return [node,...nodes(node.props?.children)];}
function textOf(node){if(Array.isArray(node))return node.map(textOf).join(' ');if(typeof node==='string'||typeof node==='number')return String(node);return node&&typeof node==='object'?textOf(node.props?.children):'';}

test('Super Admin renders disabled Stripe from the gateway API and uses the exact versioned availability action',async()=>{
 const data=await getCardGateways({query:async()=>[[{provider:'stripe',enabled:0,version:6}]]});
 globalThis.__adminGatewayView={query:{data,isLoading:false,isError:false},calls:[],invalidations:[]};
 const tree=CardGatewayManager({gateway:null,onSelect:()=>{}});
 const button=nodes(tree).find(node=>node.props?.role==='switch'&&node.props['aria-label']==='openTILL PAY availability');
 assert.ok(button,'disabled Stripe remains present in the admin list');
 assert.equal(button.props['aria-checked'],false);
 assert.match(textOf(tree),/In-person \+ online/);
 const chipLink=nodes(tree).find(node=>node.type==='a'&&node.props.href==='/Marketplace');
 assert.equal(chipLink,undefined);assert.match(textOf(tree),/No Chip required/);
 await button.props.onClick();
 assert.deepEqual(globalThis.__adminGatewayView.calls,[{name:'saveCardGateway',body:{provider:'stripe',enabled:true,version:6}}]);
 assert.ok(globalThis.__adminGatewayView.invalidations.some(key=>key[0]==='card-gateways'));
 assert.ok(globalThis.__adminGatewayView.invalidations.some(key=>key[0]==='stripe-merchant-config'));
});
