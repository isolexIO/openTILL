import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeBoardingBusiness, boardingPercentagesTotal100, validateBoardingEdgeProgram} from './north-boarding-requirements.mjs';

const valid = () => ({businessSince:'2020-02-29',billingModelDistribution:{oneTimePercentage:80,recurringPercentage:20},hasCreditCardProcessingHistory:false});
const options = {today:'2026-12-01'};
test('business established date is required, real, exact and never future', () => {
  assert.equal(normalizeBoardingBusiness(valid(),options).businessSince,'2020-02-29');
  for (const date of [undefined,null,'','2026-12-02','2026-2-01','2026-02-29','1900-02-29','2026-04-31','2026-00-10','0000-01-01','2026-01-01T00:00:00Z']) {
    assert.throws(()=>normalizeBoardingBusiness({...valid(),businessSince:date},options),e=>e.code==='NORTH_BOARDING_BUSINESS_DATE');
  }
  for (const date of ['2000-02-29','2026-12-01']) assert.equal(normalizeBoardingBusiness({...valid(),businessSince:date},options).businessSince,date);
  assert.throws(()=>normalizeBoardingBusiness({...valid(),businessSince:undefined,yearsInBusiness:5,monthsInBusiness:0},options));
});
test('billing totals use exact decimals without limiting legitimate precision', () => {
  for (const pair of [[100,0],[0,100],[33.3333333,66.6666667],[0.000001,99.999999],[0.1,99.9]]) assert.equal(boardingPercentagesTotal100(...pair),true);
  for (const pair of [[99,0],[100,1],[-1,101],['100',0],[null,100],[NaN,100],[Infinity,0],[33.333333333333336,66.66666666666667],[1e-20,100]]) assert.equal(boardingPercentagesTotal100(...pair),false);
  for (const distribution of [null,{},[],{oneTimePercentage:50},{oneTimePercentage:50,recurringPercentage:49.99}]) assert.throws(()=>normalizeBoardingBusiness({...valid(),billingModelDistribution:distribution},options),e=>e.code==='NORTH_BOARDING_BILLING_DISTRIBUTION');
});
test('processing history requires an explicit boolean and output excludes legacy/extra fields', () => {
  for (const value of [undefined,null,'false','true',0,1]) assert.throws(()=>normalizeBoardingBusiness({...valid(),hasCreditCardProcessingHistory:value},options),e=>e.code==='NORTH_BOARDING_PROCESSING_HISTORY');
  for (const value of [true,false]) assert.equal(normalizeBoardingBusiness({...valid(),hasCreditCardProcessingHistory:value},options).hasCreditCardProcessingHistory,value);
  assert.deepEqual(normalizeBoardingBusiness({...valid(),yearsInBusiness:10,monthsInBusiness:2,privateExtra:'never forward'},options),valid());
});
test('Edge fee applies only to all three conditions, never changes pricing', () => {
  for (const flat of [true,false]) for (const edge of [true,false]) for (const discount of [true,false]) {
    const input={isFlatRatePricing:flat,equipment:[{isTerminal:true,isEdgeProgramEnabled:edge,isCashDiscountProgramEnabled:discount}]};
    const unchanged=structuredClone(input);
    if (flat&&edge&&discount) {
      for (const fee of [undefined,null,0,'9.95',9.94,9.96,NaN]) assert.throws(()=>validateBoardingEdgeProgram({...input,edgeProgramFee:fee}),e=>e.code==='NORTH_BOARDING_EDGE_FEE');
      assert.deepEqual(validateBoardingEdgeProgram({...input,edgeProgramFee:9.95}),{required:true});
    } else assert.deepEqual(validateBoardingEdgeProgram(input),{required:false});
    assert.deepEqual(input,unchanged);
  }
  assert.deepEqual(validateBoardingEdgeProgram({isFlatRatePricing:true,equipment:[]}),{required:false});
  assert.throws(()=>validateBoardingEdgeProgram({isFlatRatePricing:true,equipment:[{isTerminal:false,isEdgeProgramEnabled:true},{isTerminal:true,isEdgeProgramEnabled:false,isCashDiscountProgramEnabled:true}]}),e=>e.code==='NORTH_BOARDING_EDGE_FEE');
});
test('cash discount on confirmed nonterminals does not require an Edge fee',()=>{
  for(const discount of [undefined,null,true,false]){
    const equipment=[{isTerminal:false,isEdgeProgramEnabled:true,isCashDiscountProgramEnabled:discount},{isTerminal:true,isEdgeProgramEnabled:false,isCashDiscountProgramEnabled:false}];
    assert.deepEqual(validateBoardingEdgeProgram({isFlatRatePricing:true,equipment}),{required:false});
  }
});
test('unknown pricing/equipment states cannot be coerced into fee exemptions', () => {
  const equipment=[{isTerminal:true,isEdgeProgramEnabled:true,isCashDiscountProgramEnabled:true}];
  for (const flat of [undefined,null,'true','false',1,0]) assert.throws(()=>validateBoardingEdgeProgram({isFlatRatePricing:flat,equipment,edgeProgramFee:9.95}),e=>e.code==='NORTH_BOARDING_PRICING_UNVERIFIED');
  for (const value of [undefined,null,{},[{}],[{isEdgeProgramEnabled:true,isCashDiscountProgramEnabled:true}],[{isTerminal:true,isEdgeProgramEnabled:true,isCashDiscountProgramEnabled:null}],[{isTerminal:false,isEdgeProgramEnabled:null}],Array(501).fill(equipment[0])]) assert.throws(()=>validateBoardingEdgeProgram({isFlatRatePricing:true,equipment:value,edgeProgramFee:9.95}),e=>e.code==='NORTH_BOARDING_PRICING_UNVERIFIED');
});
