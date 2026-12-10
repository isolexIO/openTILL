import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import pool from '../db.js';
import {safeOperationalError} from '../security-logging.js';

const root = process.cwd();
const outDir = path.join(root, 'public', 'news-images');
const LIMIT = 5;
const model = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function migrate() {
  const [cols] = await pool.query("SHOW COLUMNS FROM blog_articles LIKE 'image_url'");
  if (!cols.length) await pool.query('ALTER TABLE blog_articles ADD COLUMN image_url VARCHAR(1000) NULL');
  await pool.query(`CREATE TABLE IF NOT EXISTS blog_image_jobs (
    article_id CHAR(36) PRIMARY KEY,
    status ENUM('pending','processing','done','failed','skipped') NOT NULL DEFAULT 'pending',
    attempts INT NOT NULL DEFAULT 0,
    next_attempt_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    locked_at DATETIME NULL,
    error_message TEXT NULL,
    generated_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_status_next (status,next_attempt_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await pool.query(`CREATE TABLE IF NOT EXISTS blog_image_attempts (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    article_id CHAR(36) NOT NULL,
    attempted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    outcome ENUM('started','succeeded','failed') NOT NULL DEFAULT 'started',
    INDEX idx_attempt_time (attempted_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await pool.query(`CREATE TABLE IF NOT EXISTS blog_image_settings (
    setting_key VARCHAR(80) PRIMARY KEY,
    setting_value VARCHAR(255) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await pool.query("INSERT IGNORE INTO blog_image_settings (setting_key,setting_value) VALUES ('enabled','0'),('backfill','1')");
  console.log('[images] migration complete');
}
async function enqueue() {
  const [[setting]] = await pool.query("SELECT setting_value FROM blog_image_settings WHERE setting_key='backfill'");
  if (setting?.setting_value !== '1') return;
  await pool.query(`INSERT IGNORE INTO blog_image_jobs (article_id)
    SELECT a.id FROM blog_articles a WHERE (a.image_url IS NULL OR a.image_url='')
    AND a.published=1`);
}
async function generate(article) {
  if (!process.env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is missing');
  const prompt = `Create a sophisticated 16:9 editorial illustration for a blockchain and fintech news website. Topic: ${String(article.title).slice(0,250)}. Context: ${String(article.summary).slice(0,500)}. Category: ${article.category}. Use dark navy, cyan and subtle purple lighting, polished 3D editorial aesthetic. Depict the concept, not a literal documentary photo. No headlines, text, letters, watermarks, fake logos, or identifiable people. Do not depict financial returns as guaranteed.`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 180000);
  try {
    const response = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST', signal: ctrl.signal,
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt, size: '1536x1024', n: 1, quality: 'low' })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(`OpenAI ${response.status}: ${JSON.stringify(data.error || data).slice(0,450)}`);
    const b64 = data.data?.[0]?.b64_json;
    if (!b64) throw new Error('Image API returned no b64_json');
    const bytes = Buffer.from(b64, 'base64');
    if (bytes.length < 1000 || bytes.length > 20000000) throw new Error('Unexpected image size');
    const sig = bytes.subarray(0,8).toString('hex');
    const ext = sig.startsWith('89504e470d0a1a0a') ? 'png' : sig.startsWith('ffd8ff') ? 'jpg' : null;
    if (!ext) throw new Error('Unexpected image format');
    await fs.mkdir(outDir, { recursive: true });
    const name = `${article.id}-${crypto.randomBytes(5).toString('hex')}.${ext}`;
    const dest = path.join(outDir, name);
    await fs.writeFile(dest, bytes, { flag: 'wx', mode: 0o644 });
    return `/news-images/${name}`;
  } finally { clearTimeout(timer); }
}
async function tick() {
  const [[enabled]] = await pool.query("SELECT setting_value FROM blog_image_settings WHERE setting_key='enabled'");
  if (enabled?.setting_value !== '1') return console.log('[images] disabled');
  await enqueue();
  const conn = await pool.getConnection();
  let acquired = false;
  try {
    const [[lock]] = await conn.query("SELECT GET_LOCK('opentill_blog_images_worker_v1',0) AS got");
    if (lock.got !== 1) return console.log('[images] another worker active');
    acquired = true;
    await conn.query("UPDATE blog_image_jobs SET status='pending',locked_at=NULL WHERE status='processing' AND locked_at < NOW() - INTERVAL 15 MINUTE");
    const [[count]] = await conn.query("SELECT COUNT(*) AS n FROM blog_image_attempts WHERE attempted_at > NOW() - INTERVAL 1 HOUR");
    if (count.n >= LIMIT) return console.log('[images] hourly budget exhausted');
    const [rows] = await conn.query(`SELECT j.article_id,a.title,a.summary,a.category FROM blog_image_jobs j
      JOIN blog_articles a ON a.id=j.article_id
      WHERE j.status='pending' AND j.next_attempt_at <= NOW() AND a.published=1
      AND (a.image_url IS NULL OR a.image_url='') ORDER BY j.created_at LIMIT 1`);
    const article = rows[0];
    if (!article) return console.log('[images] queue empty');
    await conn.query("UPDATE blog_image_jobs SET status='processing',locked_at=NOW(),attempts=attempts+1 WHERE article_id=?",[article.article_id]);
    const [attempt] = await conn.query("INSERT INTO blog_image_attempts(article_id) VALUES (?)",[article.article_id]);
    try {
      const imageUrl = await generate({...article,id:article.article_id});
      const [update] = await conn.query("UPDATE blog_articles SET image_url=? WHERE id=? AND (image_url IS NULL OR image_url='')",[imageUrl,article.article_id]);
      if (!update.affectedRows) {
        await fs.unlink(path.join(root,'public',imageUrl.replace(/^\//,''))).catch(()=>{});
        await conn.query("UPDATE blog_image_jobs SET status='skipped',locked_at=NULL WHERE article_id=?",[article.article_id]);
      } else {
        await conn.query("UPDATE blog_image_jobs SET status='done',locked_at=NULL,generated_at=NOW(),error_message=NULL WHERE article_id=?",[article.article_id]);
      }
      await conn.query("UPDATE blog_image_attempts SET outcome='succeeded' WHERE id=?",[attempt.insertId]);
      console.log('[images] generated',article.article_id);
    } catch(e) {
      const [[job]] = await conn.query('SELECT attempts FROM blog_image_jobs WHERE article_id=?',[article.article_id]);
      await conn.query("UPDATE blog_image_jobs SET status=?,locked_at=NULL,next_attempt_at=DATE_ADD(NOW(),INTERVAL 60 MINUTE),error_message=? WHERE article_id=?",[job.attempts>=3?'failed':'pending',JSON.stringify(safeOperationalError(e)),article.article_id]);
      await conn.query("UPDATE blog_image_attempts SET outcome='failed' WHERE id=?",[attempt.insertId]);
      console.error('[images] failed:',safeOperationalError(e));
    }
  } finally {
    if (acquired) await conn.query("SELECT RELEASE_LOCK('opentill_blog_images_worker_v1')");
    conn.release();
  }
}
const command = process.argv[2] || '--once';
try {
  await migrate();
  if (command === '--migrate') {} else if (command === '--once') await tick();
  else if (command === '--loop') { while(true) { try { await tick(); } catch(e) { console.error('[images]',safeOperationalError(e)); } await sleep(12*60*1000); } }
  else throw new Error('Use --migrate, --once, or --loop');
} catch(e) { console.error('[images] Worker failed:',safeOperationalError(e)); process.exitCode=1; }
finally { if(command!=='--loop') await pool.end().catch(error=>{console.error('[images] Database close failed:',safeOperationalError(error));process.exitCode=1;}); }
