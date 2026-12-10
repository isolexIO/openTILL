import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {throttle,route} from './workflow-store.js';
import {getChipWizardService} from './chip-wizard-service.js';
export function createChipWizardRouter({db=pool,auth=requireAuth,service,...dependencies}={}){
 const router=Router(),wizard=service||getChipWizardService(db,dependencies);
 router.post('/api/builder/chip-wizard/:action',auth,throttle(90),route(req=>wizard.handle(req.params.action,req)));
 return router;
}
export default createChipWizardRouter();
