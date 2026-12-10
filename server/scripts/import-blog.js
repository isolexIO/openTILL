import 'dotenv/config';
import pool from '../db.js';
import { importBlogFeeds } from '../blog-routes.js';
import {safeOperationalError} from '../security-logging.js';

try {
  console.log('[blog] Import started:', new Date().toISOString());
  await importBlogFeeds();
  console.log('[blog] Import completed:', new Date().toISOString());
} catch (error) {
  console.error('[blog] Import failed:', safeOperationalError(error));
  process.exitCode = 1;
} finally {
  await pool.end().catch(error=>{console.error('[blog] Database close failed:',safeOperationalError(error));process.exitCode=1;});
}
