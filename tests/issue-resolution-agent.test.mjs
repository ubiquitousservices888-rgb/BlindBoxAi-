import test from 'node:test';
import assert from 'node:assert/strict';
import {triageIssues} from '../lib/issue-resolution-agent.mjs';
const base={number:10,title:'Fix failing checks',state:'open',severity:'high',projectId:'blindboxai',testsPassed:true,ownerApproval:true,independentReviewApproved:true,productionVerified:true,ciFailed:false,securityFinding:false,unresolvedReviewThreads:0,owner:'review-operator'};
test('valid verified issue is closure eligible',()=>{const r=triageIssues([base],{projectId:'blindboxai'});assert.equal(r.status,'triaged');assert.equal(r.queue[0].readyToClose,true)});
test('unverified review blocks closure',()=>{const r=triageIssues([{...base,independentReviewApproved:false}],{projectId:'blindboxai'});assert.equal(r.queue[0].readyToClose,false);assert.ok(r.queue[0].blockers.includes('independent-review-unverified'))});
test('cross project issue fails closed',()=>assert.equal(triageIssues([{...base,projectId:'other'}],{projectId:'blindboxai'}).status,'blocked'));
test('duplicate issue fails closed',()=>assert.equal(triageIssues([base,base],{projectId:'blindboxai'}).status,'blocked'));
test('failed CI blocks closure',()=>assert.equal(triageIssues([{...base,ciFailed:true}],{projectId:'blindboxai'}).queue[0].readyToClose,false));
test('missing tests block closure',()=>assert.equal(triageIssues([{...base,testsPassed:false}],{projectId:'blindboxai'}).queue[0].readyToClose,false));
test('severity order is deterministic',()=>{const r=triageIssues([{...base,number:11,severity:'low'},base],{projectId:'blindboxai'});assert.deepEqual(r.queue.map(x=>x.issueNumber),[10,11])});

test('missing evidence and owner fail closed',()=>{const r=triageIssues([{number:21,title:'Unknown',state:'open',severity:'critical',projectId:'blindboxai'}],{projectId:'blindboxai'});assert.equal(r.queue[0].readyToClose,false);assert.ok(r.queue[0].blockers.includes('review-threads-unverified-or-open'));assert.ok(r.queue[0].blockers.includes('owner-unassigned'))});
test('unknown CI result fails closed',()=>{const {ciFailed,...unknown}=base;const r=triageIssues([unknown],{projectId:'blindboxai'});assert.equal(r.queue[0].readyToClose,false);assert.ok(r.queue[0].blockers.includes('ci-not-confirmed-passing'))});
