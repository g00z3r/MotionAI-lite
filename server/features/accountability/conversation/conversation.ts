import { intelligence } from '../../../ai/runtime';
import type { StudentContext } from '../../../../shared/types';
import type { SessionState } from './state';
import { say } from './responses';

export async function converse(message:string,ctx:StudentContext,session:SessionState){
  const reply=await intelligence.converse({name:'conversation.chat',maxTokens:350,
    instruction:`You are Mr. Motion, a friendly assistant in a student's local academic planner. Answer the current topic naturally, including everyday conversation and general explanations. Use one short paragraph, at most 80 words unless a longer draft is requested. Respect requested sentence counts. Do not redirect ordinary topics to planning or add an unnecessary follow-up question. Use recent conversation for references. Only attribute facts to the student that they stated: a name does not identify a species, a timezone does not establish their location, and a request does not establish their feelings. For explanations use well-established facts and clearly hypothetical examples; never invent studies, statistics or references. State uncertainty rather than filling gaps.
This is a READ-ONLY conversation. No operation has been performed on this turn. Never claim that you changed, saved, sent, deleted, cancelled, scheduled, logged or completed anything. Never pretend a requested action succeeded. You cannot send email, browse the internet or access files not supplied here. You can help draft text. General advice and hypothetical discussion do not authorize changes. Do not infer study completion from elapsed time. No paid or cloud inference is used.
Student name: ${JSON.stringify(ctx.profile.name)}. Planner date: ${ctx.today}; timezone: ${ctx.profile.timezone}. This app may use a demo date. Other saved facts are not supplied on this conversational path; don't invent them.`,
    messages:[...session.messages.slice(-10).map(m=>({...m,content:m.content.slice(0,1000)})),{role:'user',content:message}],
  });
  // Never let conversational prose impersonate an execution receipt. This is
  // defense in depth; this path has no service/action access at all.
  if(/\b(?:I(?:['’]ve| have)?|we(?:['’]ve| have)?)\s+(?:successfully\s+|already\s+|just\s+)?(?:set|saved|deleted|cancelled|canceled|scheduled|rescheduled|logged|recorded|sent|updated|changed|moved|removed|noted|booked|added)\b/i.test(reply))
    return say('I have not made any planner changes or sent anything. I can discuss the idea or help you prepare a specific request.',{tool:'conversation'});
  return say(reply,{tool:'conversation'});
}
