import { Router } from 'express';
import pool from './db.js';
import { requireAdmin } from './auth.js';
const router=Router();
router.use('/api/blog/admin/images',requireAdmin);
router.get('/api/blog/admin/images/status',async(req,res,next)=>{try{
 const [[counts]]=await pool.query(`SELECT COUNT(*) AS total, SUM(status='pending') AS pending, SUM(status='processing') AS processing, SUM(status='done') AS done, SUM(status='failed') AS failed FROM blog_image_jobs`);
 const [[hour]]=await pool.query('SELECT COUNT(*) AS used FROM blog_image_attempts WHERE attempted_at > NOW() - INTERVAL 1 HOUR');
 const [[settings]]=await pool.query("SELECT MAX(IF(setting_key='enabled',setting_value,NULL)) AS enabled, MAX(IF(setting_key='backfill',setting_value,NULL)) AS backfill FROM blog_image_settings");
 const [recent]=await pool.query('SELECT j.article_id,j.status,j.attempts,j.error_message,a.title FROM blog_image_jobs j JOIN blog_articles a ON a.id=j.article_id ORDER BY j.updated_at DESC LIMIT 25');
 res.json({counts,hourly_used:hour.used,hourly_limit:5,settings,recent});
}catch(e){next(e)}});
router.patch('/api/blog/admin/images/settings',async(req,res,next)=>{try{
 for(const key of ['enabled','backfill']) if(typeof req.body?.[key]==='boolean') await pool.query('UPDATE blog_image_settings SET setting_value=? WHERE setting_key=?',[req.body[key]?'1':'0',key]);
 res.json({success:true});
}catch(e){next(e)}});
router.post('/api/blog/admin/images/enqueue',async(req,res,next)=>{try{
 const [result]=await pool.query(`INSERT IGNORE INTO blog_image_jobs(article_id) SELECT id FROM blog_articles WHERE published=1 AND (image_url IS NULL OR image_url='')`);
 res.json({success:true,queued:result.affectedRows});
}catch(e){next(e)}});
router.post('/api/blog/admin/images/retry/:id',async(req,res,next)=>{try{
 await pool.query("UPDATE blog_image_jobs SET status='pending',attempts=0,next_attempt_at=NOW(),error_message=NULL WHERE article_id=? AND status='failed'",[req.params.id]);
 res.json({success:true});
}catch(e){next(e)}});
export default router;
