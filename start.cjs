const path = require('node:path');

process.chdir(__dirname);

require('dotenv').config({
  path: path.join(__dirname, '.env')
});

// Keep the local model attached to this supervised app process. The supervisor
// adopts an existing healthy service and only starts its own after refusal.
const { createLocalAISupervisor } = require('./server/local-ai-supervisor.cjs');
const localAI = process.env.MARKETING_AI_PROVIDER === 'ollama'
  ? createLocalAISupervisor().start() : null;
globalThis.openTILLStopLocalAI = () => localAI?.stop();

import('./server/index.js').catch(async error => {
  console.error('openTILL startup failed',{code:['ERR_MODULE_NOT_FOUND','ERR_DLOPEN_FAILED','ERR_INVALID_ARG_TYPE','ER_ACCESS_DENIED_ERROR','ER_NO_SUCH_TABLE'].includes(error?.code)?error.code:'STARTUP_FAILED'});
  await localAI?.stop();
  process.exit(1);
});
