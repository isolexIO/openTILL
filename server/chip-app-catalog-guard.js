import {isDeepStrictEqual} from 'node:util';

const fail = () => { throw Object.assign(new Error('Builder app changes require Test App and Approve & Publish in Builder Submissions'), {status:403}); };
const protectedFields = ['app','app_tested','app_reviewed_by','app_reviewed_at','setup_instructions','activation_type','builder_id','submission_id','source','package_id','package_sha256','hosting_type'];
export function assertChipAppCatalogWrite(previous, next) {
  const builder = previous?.activation_type === 'builder_extension' || next?.activation_type === 'builder_extension' || previous?.source === 'builder_submission' || next?.source === 'builder_submission';
  if (!builder && !protectedFields.slice(0,4).some(field => Object.hasOwn(next, field))) return;
  if (!previous) fail();
  for (const field of protectedFields) if (!isDeepStrictEqual(previous[field], next[field])) fail();
  if (builder && (next.require_chip_nft !== true || !Array.isArray(next.feature_flags) || next.feature_flags.length)) fail();
}
