import pool from './db.js';
import {fail, transaction} from './workflow-store.js';
import {AMBASSADOR_COURSE} from '../shared/ambassador-course.js';

const ENTITY = 'AmbassadorTrainingProgress';
const roles = new Set(['ambassador', 'dealer_admin', 'dealer_staff', 'root_admin', 'super_admin', 'admin']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function trainingUser(req, {write = false} = {}) {
  const user = req.user;
  if (!user || typeof user.id !== 'string' || !user.id || user.id.length > 100) throw fail(401, 'Sign-in required');
  if (!roles.has(user.role)) throw fail(403, 'Ambassador training access required');
  if (write && (req.merchantPreview || req.actor || user.is_impersonating === true)) {
    throw fail(403, 'Use your own account to save training progress');
  }
  return user.id;
}

function decode(value) {
  try {
    const data = typeof value === 'string' ? JSON.parse(value) : value;
    if (!object(data)) throw Error('Invalid progress');
    return data;
  } catch {
    throw fail(503, 'Saved training progress is temporarily unavailable. Please retry.', 'TRAINING_PROGRESS_UNAVAILABLE');
  }
}

function publicProgress(row, course) {
  const stored = row ? decode(row.record_json) : null;
  const current = stored?.course_id === course.id && stored.version === course.version;
  const completed = current && Array.isArray(stored.completed_modules) ? new Set(stored.completed_modules) : new Set();
  return {
    success: true,
    course_id: course.id,
    version: course.version,
    completed_modules: course.modules.filter(module => completed.has(module.id)).map(module => module.id),
    updated_at: current && typeof stored.updated_at === 'string' && Number.isFinite(Date.parse(stored.updated_at)) ? stored.updated_at : null,
  };
}

export async function getTrainingProgress(req, db = pool, course = AMBASSADOR_COURSE) {
  const userId = trainingUser(req);
  const [[row]] = await db.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? LIMIT 1', [ENTITY, userId]);
  return publicProgress(row, course);
}

export function validateTrainingAttempt(req, course = AMBASSADOR_COURSE) {
  trainingUser(req, {write: true});
  const module = course.modules.find(item => item.id === req.params?.moduleId);
  if (!module) throw fail(404, 'Training module not found');
  const body = req.body;
  if (!object(body) || Object.keys(body).some(key => !['version', 'answers', 'practice_complete'].includes(key))) {
    throw fail(400, 'Submit the module answers and practice confirmation only');
  }
  if (body.version !== course.version) throw fail(409, 'The course has changed. Reload it before saving progress.', 'COURSE_VERSION_CHANGED');
  if (body.practice_complete !== true) throw fail(400, 'Complete the practice exercise before saving this module');
  if (!object(body.answers) || Object.keys(body.answers).length !== module.questions.length
      || module.questions.some(question => !Object.hasOwn(body.answers, question.id)
        || typeof body.answers[question.id] !== 'string'
        || !question.options.some(option => option.id === body.answers[question.id]))) {
    throw fail(400, 'Choose one answer for each module question');
  }
  const feedback = module.questions.map(question => ({
    question_id: question.id,
    correct: body.answers[question.id] === question.answer,
    explanation: question.explanation,
  }));
  return {module, feedback, passed: feedback.length > 0 && feedback.every(item => item.correct)};
}

export async function submitTrainingModule(req, db = pool, course = AMBASSADOR_COURSE, now = Date.now()) {
  const userId = trainingUser(req, {write: true});
  const {module, feedback, passed} = validateTrainingAttempt(req, course);
  if (!passed) return {success: true, passed: false, feedback};
  return transaction(db, async conn => {
    // The account row exists before the first progress row. Lock it first so
    // concurrent first-time completions cannot overwrite one another.
    const [[user]] = await conn.query('SELECT id,role,status FROM users WHERE id=? FOR UPDATE', [userId]);
    if (!user || user.status !== 'active') throw fail(401, 'Sign-in required');
    if (!roles.has(user.role)) throw fail(403, 'Ambassador training access required');
    const [[stored]] = await conn.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? FOR UPDATE', [ENTITY, userId]);
    const progress = publicProgress(stored, course);
    if (progress.completed_modules.includes(module.id)) return {...progress, passed: true, feedback};
    const completed = new Set([...progress.completed_modules, module.id]);
    const record = {
      course_id: course.id,
      version: course.version,
      completed_modules: course.modules.filter(item => completed.has(item.id)).map(item => item.id),
      updated_at: new Date(now).toISOString(),
    };
    await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?) ON DUPLICATE KEY UPDATE record_json=VALUES(record_json),updated_at=CURRENT_TIMESTAMP', [ENTITY, userId, JSON.stringify(record)]);
    return {success: true, ...record, passed: true, feedback};
  });
}
