export const W9_REVISION='March 2024';
export const W9_CERTIFICATION=[
'The number shown on this form is my correct taxpayer identification number (or I am waiting for a number to be issued to me); and',
'I am not subject to backup withholding because (a) I am exempt from backup withholding, or (b) I have not been notified by the Internal Revenue Service (IRS) that I am subject to backup withholding as a result of a failure to report all interest or dividends, or (c) the IRS has notified me that I am no longer subject to backup withholding; and',
'I am a U.S. citizen or other U.S. person (defined below); and',
'The FATCA code(s) entered on this form (if any) indicating that I am exempt from FATCA reporting is correct.'
];
export const W9_FIELDS=[['name','1. Name as shown on your tax return',120],['business','2. Business / disregarded entity name (if different)',120],['other','Other tax classification',70],['exempt','4. Exempt payee code (if any)',2],['fatca','FATCA exemption code (if any)',1],['address','5. Street address, apartment or suite',150],['city','6. City, state and ZIP code',120],['requester','Requester name and address (optional)',150],['accounts','7. Account numbers (optional)',150]];
export const W9_CLASSES=['Individual/sole proprietor','C corporation','S corporation','Partnership','Trust/estate','LLC','Other'];
export function validateW9(body,signing=false){
 const d={};for(const [key,,max]of W9_FIELDS){if(typeof body[key]!=='string'||body[key].length>max||/[\x00-\x1f]/.test(body[key]))throw Error('Invalid '+key);d[key]=body[key].trim();}
 if(!d.name||!d.address||!d.city)throw Error('Name and mailing address are required');
 if(body.us_person!==true)throw Error('Form W-9 is only for U.S. persons. Use the appropriate IRS non-U.S. form instead.');
 if(!W9_CLASSES.includes(body.classification))throw Error('Choose one federal tax classification');d.classification=body.classification;
 d.llc=body.classification==='LLC'?body.llc:'';if(d.classification==='LLC'&&!['C','S','P'].includes(d.llc))throw Error('Choose the LLC federal tax classification');
 if(d.classification==='Other'&&!d.other)throw Error('Describe the other tax classification');
 if(d.exempt&&!/^(?:[1-9]|1[0-3])$/.test(d.exempt))throw Error('Exempt payee code must be 1–13 or blank');if(d.fatca&&!/^[A-M]$/.test(d.fatca))throw Error('FATCA code must be A–M or blank');
 d.foreign_partners=body.foreign_partners===true;if(d.foreign_partners&&!['Partnership','Trust/estate'].includes(d.classification)&&!(d.classification==='LLC'&&d.llc==='P'))throw Error('Line 3b applies only to the listed flow-through classifications');
 d.tin_type=body.tin_type;if(!['SSN','EIN'].includes(d.tin_type))throw Error('Choose SSN or EIN');d.tin=String(body.tin||'').replace(/[ -]/g,'');if(!/^\d{9}$/.test(d.tin)||/^0{9}$/.test(d.tin))throw Error('Enter a nine-digit taxpayer identification number');
 d.backup_withholding=body.backup_withholding===true;d.us_person=true;
 if(signing){if(body.certify!==true||body.authorized!==true||typeof body.signature!=='string'||!body.signature.trim()||body.signature.length>120||/[\x00-\x1f]/.test(body.signature))throw Error('Review the certification, confirm authority and enter your full legal name as your electronic signature');d.signature=body.signature.trim();}
 return d;
}
export function mayReadW9(user,owner){return !!user&&(user.id===owner||['root_admin','super_admin'].includes(user.role));}
