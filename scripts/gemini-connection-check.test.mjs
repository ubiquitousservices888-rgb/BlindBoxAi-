import test from 'node:test';
import assert from 'node:assert/strict';
import { checkGeminiModels } from './gemini-connection-check.mjs';
const key = 'never-print-this';
test('requires existing key without sending network requests', async () => {
 let called = 0;
 assert.deepEqual(await checkGeminiModels({ fetchImpl: async () => { called++; } }), { status: 'UNKNOWN', reason: 'key_missing' });
 assert.equal(called, 0);
});
test('GET models only, bounded pagination and no credential in query string', async () => {
 let count=0;
 const r = await checkGeminiModels({apiKey:key, fetchImpl: async (url,opts) => {
   count++;
   assert.equal(new URL(url).origin, 'https://generativelanguage.googleapis.com');
   assert.equal(new URL(url).pathname, '/v1beta/models');
   assert.equal(opts.method, 'GET');
   assert.equal(opts.redirect, 'error');
   assert.equal(opts.headers['x-goog-api-key'], key);
   assert.equal(url.includes(key), false);
   assert.equal(Object.keys(opts).includes('body'), false);
   return { status:200, redirected:false, json: async()=> count === 1 ? {models:[{name:'models/gemini-2.5-flash', supportedGenerationMethods:['generateContent']}],nextPageToken:'next'} : {models:[{name:'models/test'}]} };
 }});
 assert.equal(count,2);
 assert.equal(r.status,'PASS');
 assert.equal(r.modelCount,2);
 assert.deepEqual(r.models[0],{name:'models/gemini-2.5-flash',generateContent:true});
});
test('provider failures return status only and never leak response', async()=> {
 const r=await checkGeminiModels({apiKey:key,fetchImpl:async()=>({status:403,redirected:false,json:async()=>({error:{message:key}})})});
 assert.deepEqual(r,{status:'FAIL',reason:'provider_http_error',httpStatus:403});
 assert.equal(JSON.stringify(r).includes(key),false);
});
test('rejects redirects and unexpected payloads', async()=> {
 assert.equal((await checkGeminiModels({apiKey:key,fetchImpl:async()=>({status:200,redirected:true})})).status,'FAIL');
 assert.equal((await checkGeminiModels({apiKey:key,fetchImpl:async()=>({status:200,redirected:false,json:async()=>({foo:'bar'})})})).reason,'unexpected_provider_schema');
});
