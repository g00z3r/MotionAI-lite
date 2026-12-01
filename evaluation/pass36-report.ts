import type { AssistantResponse } from '../server/features/accountability/conversation/state';
// Keep answers, decisions and diagnostics reviewable without copying hundreds
// of synthetic schedule records into every benchmark row.
export function reportResponse(r:AssistantResponse){
 return {status:r.status,reply:r.reply,mutated:r.mutated,tool:r.tool,
   pendingAction:r.pendingAction?{tool:r.pendingAction.tool,summary:r.pendingAction.summary}:undefined,
   schedule:r.schedule?{proposalId:r.schedule.proposalId,needsApproval:r.schedule.needsApproval,message:r.schedule.message}:undefined,
   data:{intelligence:r.data?.intelligence,navigation:r.data?.navigation,partial:r.data?.partial,steps:r.data?.steps},
 };
}
