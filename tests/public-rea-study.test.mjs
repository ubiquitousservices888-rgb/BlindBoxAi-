import test from 'node:test';
import assert from 'node:assert/strict';
import {REA_REFERENCES,planPublicREA} from '../lib/public-rea-study.mjs';
const auth=name=>({allowed:true,scope:name,projectId:'blindboxai'});
test('all three public reference systems have scoped REA plans',()=>{assert.equal(REA_REFERENCES.length,3);for(const ref of REA_REFERENCES){const result=planPublicREA({projectId:'blindboxai',target:ref.name,authorization:auth(ref.name)});assert.equal(result.status,'planned');assert.equal(result.steps.length,7);}});
test('unapproved and cross-project research is blocked',()=>{assert.equal(planPublicREA({projectId:'blindboxai',target:'OpenHands'}).status,'blocked');assert.equal(planPublicREA({projectId:'blindboxai',target:'OpenHands',authorization:{...auth('OpenHands'),projectId:'other'}}).status,'blocked');});
test('unknown targets are blocked',()=>assert.equal(planPublicREA({projectId:'blindboxai',target:'unknown',authorization:auth('unknown')}).status,'blocked'));
