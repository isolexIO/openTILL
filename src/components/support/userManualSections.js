// Public source distribution intentionally omits the private operator runbook.
// This module must not be imported by the public User Guide.
export const GUIDE_UPDATED = '2026-12-10';
export const PRIVATE_MANUAL_OMITTED = true;
export const userManualSections = Object.freeze([{
  id: 'private-operator-documentation',
  title: 'Private operator documentation',
  content: [{
    title: 'Authorized operators only',
    content: 'The operational manual is distributed privately to authorized openTILL operators. It is not included in this public source snapshot. Use the role-restricted manual supplied for your deployment.'
  }]
}]);
