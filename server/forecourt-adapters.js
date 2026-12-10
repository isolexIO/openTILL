// Vendor protocols are licensed partner interfaces. These descriptors are
// integration targets, not reverse-engineered device commands or live drivers.
export const forecourtAdapters=Object.freeze({
 verifone_commander:Object.freeze({vendor:'Verifone Commander',state:'vendor_interface_required',physical_control:false,program:'Verifone petroleum partner / Horizon interface access'}),
 gilbarco_passport:Object.freeze({vendor:'Gilbarco Passport',state:'vendor_interface_required',physical_control:false,program:'Passport Third Party Partner Interface Portal'})
});
export async function executePhysicalCommand(vendor){
 const known=Object.hasOwn(forecourtAdapters,vendor);
 throw Object.assign(Error(known?'Vendor-approved forecourt adapter, site commissioning and certification are required before physical pump commands can run.':'Unsupported forecourt controller'),{status:known?503:400,code:'FORECOURT_ADAPTER_NOT_ACTIVE'});
}
