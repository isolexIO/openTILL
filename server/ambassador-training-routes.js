import {Router} from 'express';
import {requireAuth} from './auth.js';
import {route, throttle} from './workflow-store.js';
import {getTrainingProgress, submitTrainingModule} from './ambassador-training.js';

const router = Router();
router.use('/api/ambassador-training', requireAuth, (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.get('/api/ambassador-training', throttle(120), route(req => getTrainingProgress(req)));
router.post('/api/ambassador-training/modules/:moduleId', throttle(60), route(req => submitTrainingModule(req)));
export default router;
