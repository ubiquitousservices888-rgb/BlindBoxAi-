/** OpenHands-inspired isolation boundary: caller provides a real sandbox executor.
 * This adapter never runs commands on the host or silently falls back to unsafe execution.
 */
const valid=x=>typeof x==="string"&&x.trim().length>0&&x.length<=128;
export function createIsolatedRepairExecutor({sandbox,allowedTasks=[],projectId}={}) {
  return Object.freeze({async execute({taskId,taskType,projectId:requestedProject,scope,approvalRef}={}){
    if(!valid(projectId)||requestedProject!==projectId||!valid(taskId)||!valid(scope)||!valid(taskType)||!allowedTasks.includes(taskType))return {status:"blocked",reason:"unauthorized-repair-scope"};
    if(typeof sandbox?.run!=="function"||sandbox.isolated!==true||sandbox.networkDisabled!==true)return {status:"blocked",reason:"verified-isolated-sandbox-required"};
    if(/^(publish|send|spend|production-deploy|secrets|billing)$/.test(taskType))return {status:"blocked",reason:"sensitive-task-not-permitted"};
    try{
      const result=await sandbox.run(Object.freeze({taskId,taskType,projectId,scope,approvalRef}));
      if(!result||result.isolated!==true||result.networkDisabled!==true||result.exitCode!==0)return {status:"failed",reason:"sandbox-execution-not-verified"};
      return {status:"completed",taskId,evidence:result.evidence??null};
    }catch{return {status:"failed",reason:"sandbox-execution-failed"};}
  }});
}
