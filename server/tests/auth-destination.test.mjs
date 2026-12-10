import {test} from 'node:test';
import assert from 'node:assert/strict';
import {authDestination, loginRedirect} from '../../src/lib/authDestination.js';
import {signupDetails} from '../wallet-signup.js';
test('wallet login destinations follow trusted account roles',()=>{for(const [role,path] of [['super_admin','/SuperAdmin'],['root_admin','/SuperAdmin'],['builder','/BuilderDashboard'],['ambassador','/DealerDashboard'],['dealer_admin','/DealerDashboard'],['merchant_owner','/SystemMenu'],['staff','/POS'],['customer','/CustomerPortal']])assert.equal(authDestination({role}),path);});
test('public wallet signup rejects privileged and invited roles',()=>{for(const role of ['admin','super_admin','root_admin','staff','merchant_admin'])assert.throws(()=>signupDetails({role,name:'Test',email:'test@example.com',company:'Test'}));for(const role of ['builder','ambassador','merchant_owner','customer'])assert.equal(signupDetails({role,name:'Test',email:'TEST@example.com',company:'Test'}).email,'test@example.com');assert.throws(()=>signupDetails({role:'builder',name:'Test',email:'bad'}));});

test('every supported account role has a landing page', () => {
  for (const [role, expected] of [
    ['admin', '/SuperAdmin'], ['merchant_admin', '/SystemMenu'], ['merchant_manager', '/SystemMenu'],
    ['employee', '/POS'], ['cashier', '/POS'], ['manager', '/POS'],
    ['driver', '/DriverDashboard'], ['delivery', '/DriverDashboard'], ['kitchen', '/KitchenDisplay'],
    ['unknown', '/Home'],
  ]) assert.equal(authDestination({ role }), expected);
  assert.equal(authDestination(null), '/Home');
});
test('invited staff land in their assigned workspace', () => {
  for (const role of ['staff', 'employee']) {
    for (const [staff_role, expected] of [['delivery', '/DriverDashboard'], ['driver', '/DriverDashboard'], ['kitchen', '/KitchenDisplay'], ['cashier', '/POS'], ['manager', '/POS'], ['viewer', '/POS']]) {
      for (const details of [{ staff_role }, { profile: { staff_role } }, { profile: JSON.stringify({ staff_role }) }]) {
        assert.equal(authDestination({ role, ...details }), expected);
      }
    }
  }
  assert.equal(authDestination({ role: 'staff', profile: '{bad' }), '/POS');
});
test('signed-in users leave all login aliases for the dashboard matching their account', () => {
  for (const role of ['builder', 'customer', 'merchant_owner', 'ambassador', 'super_admin', 'staff']) {
    for (const path of ['/Login', '/EmailLogin', '/PinLogin', '/WalletLoginPage', '/DealerLogin', '/MagicLogin', '/login']) {
      assert.equal(loginRedirect({ role }, path, '?returnTo=https://evil.example'), authDestination({ role }));
    }
  }
});
test('public pages, signed-out login, enrollment and wallet linking are not redirected', () => {
  assert.equal(loginRedirect(null, '/Login'), null);
  for (const path of ['/BuilderDocs', '/Builders', '/Signup', '/BuilderDashboard', '/Marketplace']) assert.equal(loginRedirect({ role: 'builder' }, path), null);
  for (const query of ['?linkEvm=1', '?token=activation', '?invite=activation']) assert.equal(loginRedirect({ role: 'builder' }, '/Login', query), null);
  assert.equal(loginRedirect({ role: 'builder' }, '/WalletLoginPage', '', '#invite=activation'), null);
});
