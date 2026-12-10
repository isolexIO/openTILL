// Synthetic test bindings only. These identifiers are not provider accounts.
// Tests opt in before dynamically importing modules that pin deployment config.
export function installNorthDemoFixture() {
  Object.assign(process.env, {
    NORTH_DEMO_BINDING_ENABLED: 'true',
    NORTH_DEMO_CHECKOUT_ID: '11111111-1111-4111-8111-111111111111',
    NORTH_DEMO_PROFILE_ID: '22222222-2222-4222-8222-222222222222',
  });
}

export function installSocialSchedulerFixture() {
  Object.assign(process.env, {
    SOCIAL_SCHEDULER_BINDING_ENABLED: 'true',
    SOCIAL_SCHEDULER_CHIP_ID: 'builder-' + 'a'.repeat(40),
    SOCIAL_SCHEDULER_SUBMISSION_ID: '33333333-3333-4333-8333-333333333333',
    SOCIAL_SCHEDULER_BUILDER_ID: '44444444-4444-4444-8444-444444444444',
    SOCIAL_SCHEDULER_PACKAGE_SHA256: 'd'.repeat(64),
  });
}
