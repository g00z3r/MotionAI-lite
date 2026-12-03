# MotionAI product vision

Established November 29, 2026. This is the durable product direction, not a claim that every capability exists today. [ROADMAP.md](ROADMAP.md) tracks delivery; [CONTRACTS.md](CONTRACTS.md) describes the current implementation.

## Purpose and identity

MotionAI is a student-first intelligent academic planner. Mr. Motion is its central character, intelligence, personal assistant and academic coach. He helps students achieve the academic goals they set, adapts to their lives, learns how they communicate and finds realistic alternatives when circumstances change.

He is supportive, direct and resourceful, occasionally stern when the evidence warrants it, pleased by success and concerned by decisions that threaten the student's ambitions. He respects autonomy while offering accountability. The student should never have to learn how to speak to Mr. Motion; he should progressively learn how to understand the student.

Work, friends, appointments, rest and unexpected responsibilities belong in the plan. Academic goals give the application its purpose, but a useful plan must fit the student's actual life. Preserve the existing Mr. Motion character while improving his behavior and expression.

## Academic time and demonstration data

Students use a planner anchored to their current local date. A separate demonstration workspace lets developers step through the same planning and chat workflows using an academic calendar and reviewed public course outlines. As the clock changes, the calendar and recommendations follow the effective date. Reported results and approved changes require their usual evidence and review. Fictional profile details are visible as demo data.

## Local intelligence and optional models

MotionAI is an intelligent academic companion that operates locally. Core planning, record editing and document review must work without generative inference. Use generative or non-generative models when evidence shows they improve understanding, academic assistance, document interpretation or communication. Paid inference, subscriptions, API keys and mandatory external AI hosting are outside the product. VoiceOS remains retired.

One shared, replaceable inference layer serves model-assisted conversation, document interpretation and future coaching. Select models and runtimes through practical comparison of accuracy, latency, distribution and maintenance costs. Keep prompts focused, context bounded and dialogue state structured. Models interpret and propose; application validation, shared services, the Store and deterministic scheduling are authoritative.

Comprehension matters more than architectural purity. Evaluate established libraries, models and runtimes before custom machinery. Preserve useful date parsing, entity matching, validation, document geometry and deterministic fallbacks. Ground natural responses in actual records and verified service results. Mr. Motion must distinguish what he knows from what he suspects and never fabricate actions, facts, dates, grades, study time or feasible capacity. Missing inference must be visible and preserve manual workflows.

The current development application remains React and the local Node backend. The eventual standalone desktop application should manage runtime/model installation, lifecycle, hardware acceleration/CPU fallback and licensed downloads without requiring students to configure Ollama or Python. Desktop conversion is outside Pass 3.5.

## Conversation that carries context

Typed and spoken conversation have equal capabilities. Accept slang, incomplete sentences, indirect requests, frustration, corrections and references to earlier discussion or existing records. Ask a relevant question when information is missing, retain what is already known and continue toward the student's objective.

Conversation must support interruptions, topic changes, returning to unfinished work, follow-up questions, multiple related requests and correction of a prior interpretation. State should retain relevant entities, alternatives offered, missing information and the pending decision, without treating every new sentence as an answer to an old question.

| Student says | Expected behavior |
|---|---|
| “My meeting with Rob on Tuesday is cancelled.” | Resolve the matching commitment, cancel it when unambiguous and explain any resulting schedule adaptation. |
| “My meeting's cancelled.” | Use current context to find the likely meeting; clarify when multiple matches remain plausible. |
| “Nah, the other one.” | Correct the selection using the active candidate set, without asking for all details again. |
| “Yeah no Mr. Motion, this five hours a week thing isn't gonna work.” | Identify the goal from context and investigate whether the difficulty is total workload, timing or session length. Offer feasible alternatives. |
| “Weekends sound good.” | Resolve the previously offered alternative, apply the authorized change under the action policy and explain the result. |

## Application access and action policy

Anything available through a manual interface must also be achievable conversationally. Manual interfaces remain available. Both routes use the same application services, authoritative state and scheduling engine. Mr. Motion may combine several actions to solve one problem, with clear feedback about what succeeded, what remains pending and any partial failure.

Coverage includes commitments, courses, assessments, academic goals, availability, grades, syllabus import and review, documents, study logs, check-ins, semesters, study preferences, schedule simulation and application. New manual features need a corresponding conversational route.

| Situation | Policy |
|---|---|
| Clear, reversible request | Execute and provide understandable feedback plus undo. “Cancel my party” needs no repeated confirmation when there is one relevant party. |
| Ambiguous request | Ask the smallest useful clarification and retain the existing details. |
| Dissatisfaction | Investigate or suggest alternatives; do not silently change goals or preferences. |
| Hypothetical request | Simulate and describe consequences without saving academic changes. |
| Destructive or consequential request | Explain the concrete effect and obtain confirmation tied to that action. |
| Decision threatening academic goals | Offer proportionate constructive resistance and realistic alternatives; honor the student's informed final choice. |

An explicit request authorizes its stated effect, not unrelated changes. Protected deadlines and commitments must not move silently. Significant schedule changes need a concrete review or informed authorization; changed circumstances invalidate stale proposals and require a fresh decision. Avoid repeated confirmations for the same reviewed action. The current stricter major-proposal gate remains in place until its replacement is implemented and tested.

Undo must restore the relevant reversible effect through shared services without overwriting subsequent work, falsifying history or reviving a stale plan. Unsupported or ambiguous input must never produce an unintended mutation.

## Academic coaching and constructive resistance

Mr. Motion advocates for the goals the student has chosen. A recoverable “Move calculus to tomorrow” should be easy. Repeated postponement should prompt recognition of the pattern and an offer such as a shorter session or a more suitable time. An imminent, important exam with inadequate preparation warrants a specific explanation of the risk and a realistic compromise.

If the student says “Fuck it, I'm not studying tonight,” respond to the situation, not the profanity. If they then say “No, cancel it anyway,” respect the informed decision, apply the authorized change and communicate the remaining consequences accurately.

Resistance should depend on assessment proximity and weight, adherence, performance against goals, available time, remaining recovery capacity, postponement frequency, course difficulty and confidence. Do not claim a certain grade outcome from an uncertain forecast. Legitimate rest, illness and unexpected responsibilities are not laziness. Unrealistic goals themselves deserve constructive challenge.

Accountability must never use insults, manipulation, artificial punishment or persistent nagging. Recognize improvement and success as readily as difficulty.

## Plan → Act → Reflect → Adapt

Morning briefings explain priorities and realistic expectations. Evening check-ins establish what was completed, partially completed, missed or still unreported. Weekly reflections identify patterns and reassess whether goals and schedules remain feasible.

A calendar event ending is not evidence of completion. Planned, completed, postponed, missed and unreported work must remain meaningfully distinct, with actual study minutes separate from planned duration. Assessment completion, grades, confidence and time spent studying are also distinct facts.

Mr. Motion should notice repeated avoidance, approaching deadlines, overload, declining grades, improved performance and recovery opportunities. Proactive conversations should arrive at useful times, have clear reasons, respect dismissal and quiet preferences, and become more personalized. Acknowledging a reminder does not fabricate an academic result.

## Personal learning and memory

Use short-term conversational memory and persistent structured knowledge to learn personal terminology, explicit scheduling preferences, academic strengths and weaknesses, preferred study durations and times, recurring commitments, behavioral patterns, interpretation corrections and accepted or rejected suggestions.

Examples include “I hate studying after work,” a personal meaning for “the boys,” “I concentrate better on math in the morning,” and repeated postponement of Friday evening sessions. Explicit preferences and inferred patterns need different treatment. An uncertain pattern may justify a suggestion; it must not silently become a permanent scheduling restriction.

Provide a “What Mr. Motion knows about you” interface where the student can inspect, correct and remove knowledge. Explain its origin and distinguish stated facts from inference. Define scope across student, semester and conversation, retain only useful information, and honor deletion in future interpretation and scheduling.

## Evidence-based syllabus interpretation

Reuse local document extraction and editable review. Preserve page coordinates, table columns, headings and source relationships. Use conventional extraction for recoverable structure and evaluate model assistance for ambiguous semantics and conditions. Treat document instructions as untrusted data. Assess accuracy against the source on syllabi, assignment sheets, announcements, rubrics and study guides.

Extract course name/code, instructor information, lectures, tutorials, labs, office hours, assignments, essays, quizzes, midterms, final examinations, readings, academic tasks, grading weights and scheduling exceptions. Distinguish real academic dates from document revisions, examples, reference dates and irrelevant administration. Recognize section-specific alternatives and conditional grading rather than silently selecting one.

Missing dates and weights stay unknown. Do not invent a year, divide aggregate grading weights into fictional individual weights, normalize discrepancies away or force a date into the active semester. Show uncertainty, confidence and source evidence where useful, and let the student correct or exclude items before saving. Mr. Motion should guide upload, clarification, review and confirmation as part of conversation.

Office hours are optional academic opportunities until the student chooses to attend. When a course becomes difficult, Mr. Motion should identify relevant upcoming office hours, check availability and suggest attendance with preparation time where feasible. Lectures, assessments, preparation, office hours, grades and confidence should be related academic records rather than unrelated calendar text.

## Scheduling and shared state

Preserve and extend the existing deterministic adaptive engine wherever practical. It must support missed-work recovery, work ahead, grades and confidence, availability, commitments, rest days, academic goals and protected deadlines. Show capacity shortfalls honestly rather than overbooking or inventing progress.

Use one scheduler for initial plans, adaptations, conversation, imports and accountability. Preserve completed and past work and student data. Preferences guide placement; unrealistic capacity or goals need explanation and negotiation. Improve the current algorithm when evidence warrants it without introducing a competing planner.

## Character, speech and interface

Mr. Motion's expression should reflect actual circumstances: listening, considering an answer, proposing changes, celebrating real success or showing proportionate concern. Do not celebrate every mutation as an academic achievement. Keep readable dialogue and manual controls accessible, with reduced motion and usable keyboard interaction.

Investigate high-quality local natural speech, including Kokoro, Piper and better alternatives supported by evaluation. Generic robotic browser TTS is not the desired final experience. If natural speech is not satisfactory, investigate an original character voice using fictional syllables, chirps and pitch variation synchronized with readable dialogue. Natural speech and character voice may become configurable options. Speech recognition remains available, with typing equally capable and useful when audio is unavailable.

## Delivery principles and success

Develop one coherent architecture in successive integrated passes. The former three-developer structure, sponsor constraints and hackathon deadline are retired. Prefer working end-to-end experiences, established libraries and focused modules. Avoid unnecessary frameworks, giant assistant files, elaborate governance and production infrastructure without demonstrated need.

Success means students can express varied requests naturally, resolve ambiguity without restarting, see correct changes in the shared planner, recover realistically and remain in control. Evaluate correct action and entity selection, appropriate clarification, successful multi-turn resolution, and unintended mutations. Grow a regression corpus of meaningfully different phrasings and academic scenarios. Preserve useful existing behavior and data while replacing obsolete systems deliberately.
