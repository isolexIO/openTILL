import fs from 'node:fs/promises';import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';
export async function renderW9(d,{signedAt='',id='PREVIEW'}={}){
 const pdf=await PDFDocument.load(await fs.readFile(new URL('../private-templates/fw9.pdf',import.meta.url))),form=pdf.getForm(),font=await pdf.embedFont(StandardFonts.Helvetica);
 const fields=form.getFields();const field=n=>{const f=fields.find(x=>x.getName().endsWith('.'+n));if(!f)throw Error('W-9 template field missing');return f;};
 const fill=(n,v)=>{field(n).setText(v||'');field(n).setFontSize(9);};
 fill('f1_01[0]',d.name);fill('f1_02[0]',d.business);fill('f1_03[0]',d.llc);fill('f1_04[0]',d.other);fill('f1_05[0]',d.exempt);fill('f1_06[0]',d.fatca);fill('f1_07[0]',d.address);fill('f1_08[0]',d.city);fill('f1_09[0]',d.requester);fill('f1_10[0]',d.accounts);
 const index=['Individual/sole proprietor','C corporation','S corporation','Partnership','Trust/estate','LLC','Other'].indexOf(d.classification);field('c1_1['+index+']').check();if(d.foreign_partners)field('c1_2[0]').check();
 if(d.tin_type==='SSN'){fill('f1_11[0]',d.tin.slice(0,3));fill('f1_12[0]',d.tin.slice(3,5));fill('f1_13[0]',d.tin.slice(5));}else{fill('f1_14[0]',d.tin.slice(0,2));fill('f1_15[0]',d.tin.slice(2));}
 form.updateFieldAppearances(font);
 const page=pdf.getPages()[0];if(d.backup_withholding){for(const y of [306,296.4,286.8])page.drawLine({start:{x:36,y},end:{x:y===286.8?235:576,y},thickness:0.8,color:rgb(0,0,0)});}
 if(signedAt){page.drawText(d.signature,{x:126,y:202,size:Math.min(10,270/Math.max(1,d.signature.length)*1.7),font});page.drawText(signedAt.slice(0,10),{x:475,y:202,size:9,font});page.drawText('Electronically signed - Record '+id,{x:36,y:15,size:7,font});}
 else page.drawText('PREVIEW - NOT SIGNED OR SUBMITTED',{x:140,y:202,size:10,font,color:rgb(0.6,0,0)});
 // Immutable completed record: preserve original blank template; signed output is static.
 form.flatten();pdf.setTitle('Form W-9 - confidential');pdf.setAuthor('openTILL');return Buffer.from(await pdf.save());
}
