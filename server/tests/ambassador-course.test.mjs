import test from 'node:test';
import assert from 'node:assert/strict';
import {AMBASSADOR_COURSE as course} from '../../shared/ambassador-course.js';

test('every course module has a usable exercise and unambiguous knowledge check',()=>{
  assert.equal(course.modules.length,10);
  assert.equal(new Set(course.modules.map(m=>m.id)).size,course.modules.length);
  for(const module of course.modules){
    assert.match(module.id,/^[a-z][a-z0-9-]+$/);
    assert.ok(module.title && module.summary && module.minutes>0);
    assert.ok(module.objectives.length>0 && module.sections.length>0);
    assert.ok(module.practice.title && module.practice.steps.length>0 && module.practice.success);
    assert.equal(module.questions.length,2);
    assert.equal(new Set(module.questions.map(q=>q.id)).size,module.questions.length);
    for(const question of module.questions){
      assert.ok(question.prompt && question.explanation);
      assert.equal(new Set(question.options.map(o=>o.id)).size,question.options.length);
      assert.equal(question.options.filter(option=>option.id===question.answer).length,1);
      assert.ok(question.options.every(option=>typeof option.text==='string' && option.text.length>0));
    }
  }
});

test('all course resources stay on known openTILL learning and tool routes without fabricated referrals',()=>{
  const routes=new Set(['/home','/dealerdashboard','/industrydemo','/smpfwallet','/userguide','/marketplace','/community','/opentillpayments','/deviceshop','/taxforms','/merchantonboarding','/subscriptions','/ducdispenser','/motherboard','/features/payment-options']);
  for(const resource of course.modules.flatMap(module=>module.resources)){
    assert.ok(resource.label);
    assert.match(resource.href,/^\/(?!\/)/);
    const url=new URL(resource.href,'https://main.opentill.io');
    assert.equal(url.origin,'https://main.opentill.io');
    assert.ok(routes.has(url.pathname.toLowerCase()),resource.href);
    assert.equal(url.searchParams.has('dealer_id'),false);
    assert.equal(url.searchParams.has('token'),false);
    assert.equal(url.searchParams.has('api_key'),false);
  }
});
