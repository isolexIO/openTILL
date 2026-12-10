import dotenv from 'dotenv';
import {safeOperationalError} from '../security-logging.js';

dotenv.config({ path: new URL('../../.env', import.meta.url) });

const { default: pool } = await import('../db.js');
const { initBlog } = await import('../blog-routes.js');

try {
  await initBlog();
  console.log('Blog tables initialized successfully');
} catch (error) {
  console.error('Blog schema migration failed:', safeOperationalError(error));
  process.exitCode = 1;
} finally {
  await pool.end().catch(error=>{console.error('Database close failed:',safeOperationalError(error));process.exitCode=1;});
}
