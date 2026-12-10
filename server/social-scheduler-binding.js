// Only an operator-reviewed fixed package may use this platform adapter.
// All bindings are pinned at startup; HTTP requests cannot select them.
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const configured = process.env.SOCIAL_SCHEDULER_BINDING_ENABLED === 'true'
 && /^builder-[a-f0-9]{40}$/.test(process.env.SOCIAL_SCHEDULER_CHIP_ID || '')
 && uuid(process.env.SOCIAL_SCHEDULER_SUBMISSION_ID)
 && uuid(process.env.SOCIAL_SCHEDULER_BUILDER_ID)
 && /^[a-f0-9]{64}$/.test(process.env.SOCIAL_SCHEDULER_PACKAGE_SHA256 || '');
export const SOCIAL_SCHEDULER_CHIP_ID = configured ? process.env.SOCIAL_SCHEDULER_CHIP_ID : '';
export const SOCIAL_SCHEDULER_SUBMISSION_ID = configured ? process.env.SOCIAL_SCHEDULER_SUBMISSION_ID : '';
export const SOCIAL_SCHEDULER_BUILDER_ID = configured ? process.env.SOCIAL_SCHEDULER_BUILDER_ID : '';
export const SOCIAL_SCHEDULER_PACKAGE_SHA256 = configured ? process.env.SOCIAL_SCHEDULER_PACKAGE_SHA256 : '';

export function isSocialSchedulerRuntime(runtime){
 return configured && runtime?.app?.type==='platform'
  && runtime.app.sha256===SOCIAL_SCHEDULER_PACKAGE_SHA256
  && [SOCIAL_SCHEDULER_CHIP_ID,'preview-'+SOCIAL_SCHEDULER_SUBMISSION_ID].includes(runtime?.context?.chip_id);
}
export function decorateSocialSchedulerRuntime(runtime){
 return isSocialSchedulerRuntime(runtime)?{...runtime,app:{...runtime.app,services:['social-scheduler']}}:runtime;
}
