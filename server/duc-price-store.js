import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

// Private application state, outside the served application/public directories.
export function createDUCPriceFileStore(file=path.join(os.homedir(),'.local','state','opentill','duc-market-price.json')) {
  return {
    async load(){
      try{const stat=await fs.stat(file);if(stat.size>16_384)return null;return JSON.parse(await fs.readFile(file,'utf8'));}
      catch{return null;}
    },
    async save(record){
      await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});
      const temporary=file+'.'+crypto.randomUUID()+'.tmp';
      try{await fs.writeFile(temporary,JSON.stringify(record),{mode:0o600,flag:'wx'});await fs.rename(temporary,file);}
      finally{await fs.unlink(temporary).catch(()=>{});}
    }
  };
}
