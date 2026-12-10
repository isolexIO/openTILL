import 'dotenv/config';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import pool, { initializeDatabase } from '../db.js';
import {safeOperationalError} from '../security-logging.js';

const [name, emailArg, password] = process.argv.slice(2);
if (!name || !emailArg || !password) {
  console.error('Usage: npm run create-admin -- "Admin Name" admin@example.com "A-long-unique-password"');
  process.exit(1);
}
if (password.length < 12) {
  console.error('Password must be at least 12 characters.');
  process.exit(1);
}
const email = emailArg.trim().toLowerCase();
try {
  await initializeDatabase();
  const hash = await bcrypt.hash(password, 12);
  const id = crypto.randomUUID();
  await pool.query(
    `INSERT INTO users (id,name,email,password_hash,role,status,profile)
     VALUES (?,?,?,?, 'super_admin','active', JSON_OBJECT())`,
    [id, name.trim(), email, hash]
  );
  console.log(`Created super_admin account for ${email}. Keep the password private.`);
} catch (error) {
  if(error.code === 'ER_DUP_ENTRY') console.error('That email already has an account. Use a controlled database operation to promote an existing account.');
  else console.error('Administrator creation failed:',safeOperationalError(error));
  process.exitCode = 1;
} finally {
  await pool.end().catch(error=>{console.error('Database close failed:',safeOperationalError(error));process.exitCode=1;});
}
