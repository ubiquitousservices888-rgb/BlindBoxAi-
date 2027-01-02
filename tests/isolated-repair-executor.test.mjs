import test from 'node:test';import assert from 'node:assert/strict';import {createIsolatedRepairExecutor} from '../lib/isolated-repair-executor.mjs';
const cmd={taskId:'r1',taskType:'test',projectId:'blindboxai',scope:'PR-373'};
const make=sandbox=>createIsolatedRepairExecutor({projectId:'blindboxai',allowedTasks:['test','production-deploy'],sandbox});
test('no sandbox fails closed',async()=>assert.equal((await make().execute(cmd)).reason,'verified-isolated-sandbox-required'));
test('host-like executor is rejected',async()=>assert.equal((await make({run:async()=>({exitCode:0})}).execute(cmd)).status,'blocked'));
test('isolated sandbox evidence is required',async()=>{const sandbox={isolated:true,networkDisabled:true,run:async()=>({exitCode:0,isolated:true,networkDisabled:true,evidence:'test-report'})};assert.equal((await make(sandbox).execute(cmd)).status,'completed')});
test('sensitive execution remains blocked',async()=>{const sandbox={isolated:true,networkDisabled:true,run:async()=>({exitCode:0,isolated:true,networkDisabled:true})};assert.equal((await make(sandbox).execute({...cmd,taskType:'production-deploy'})).status,'blocked')});
test('cross-project and unapproved tasks blocked',async()=>{assert.equal((await make().execute({...cmd,projectId:'other'})).status,'blocked');assert.equal((await make().execute({...cmd,taskType:'publish'})).status,'blocked')});
