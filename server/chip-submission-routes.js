import { Router } from 'express';
import pool from './db.js';
import { requireAuth } from './auth.js';
import { submitChip } from './chip-submission-service.js';
import { reviewChipSubmission } from './chip-review-service.js';
import { getChipDeployment,queueChipDeployment } from './chip-deployment-service.js';

const router = Router();
router.post('/api/admin/chip-submissions/:id/review', requireAuth, async (req, res, next) => {
  try {
    const result = await reviewChipSubmission(pool, req, req.params.id, req.body);
    return res.set('Cache-Control', 'no-store').json({ success: true, ...result });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, error: error.message });
    next(error);
  }
});
router.post('/api/functions/submitChip', requireAuth, async (req, res, next) => {
  try {
    const result = await submitChip(pool, req.user, req.body, req.ip);
    let deployment;
    if(!result.submission.package_id){
      try{
        ({deployment}=await getChipDeployment(pool,req,result.submission.id));
        if(deployment.status==='not_requested')({deployment}=await queueChipDeployment(pool,req,result.submission.id));
      }
      catch{deployment={status:'failed',message:'Submission saved. Use Retry deployment to prepare the repository.'};}
    }
    return res.status(result.created ? 201 : 200).json({ success: true, submission: result.submission,...(deployment?{deployment}:{}) });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, error: error.message });
    next(error);
  }
});
export default router;
