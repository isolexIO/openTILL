#!/usr/bin/env node
// Read-only discovery of actual application navigation. Never prints secrets.
import {readdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,relative,join} from 'node:path';
const base=resolve(process.argv[2]||process.cwd());
const excluded=new Set(['node_modules','dist','build','.git','.next','coverage']);
const found=[];
async function walk(dir,depth=0){
 if(depth>9)return;
 for(const entry of await readdir(dir,{withFileTypes:true})){
  if(entry.isDirectory()) {if(!excluded.has(entry.name))await walk(join(dir,entry.name),depth+1);continue;}
  if(!/\.(jsx?|tsx?)$/.test(entry.name))continue;
  const path=join(dir,entry.name), rel=relative(base,path);
  if(!/^(src|client|frontend|app|pages|components)\//.test(rel.replaceAll('\\','/')))continue;
  const source=await readFile(path,'utf8');
  const patterns=[/createBrowserRouter\s*\(/g,/<Routes\b/g,/<Route\b/g,/useRoutes\s*\(/g,/BrowserRouter/g,/(Sidebar|Navigation|NavMenu|MenuItems)/g];
  const matches=[];
  for(const pattern of patterns){const hits=[...source.matchAll(pattern)];if(hits.length)matches.push(`${pattern.source}: ${hits.length}`);}
  if(matches.length)found.push({file:rel,matches});
 }
}
try{await walk(base)}catch(e){console.error(`Scan failed: ${e.message}`);process.exitCode=1;}
const report=['# openTILL navigation discovery (read-only)',`Root: ${base}`,'','No files were modified.','',...found.map(x=>`- ${x.file}: ${x.matches.join(', ')}`),'','Integration must use authenticated session-derived merchantId and server-verified admin role.'];
console.log(report.join('\n'));
