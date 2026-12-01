import models from '../../shared/localModels.json';
export function selectedModel() {
  const model = process.env.MOTION_AI_MODEL || models.default;
  if (!models.approved.includes(model)) throw new Error(`Unsupported local model ${model}. Select ${models.approved.join(', ')}.`);
  return model;
}
export function inferenceOptions(model: string, conversational = false) {
  const liquid = model.startsWith('lfm3:');
  return { num_ctx: models.contextTokens, seed: 7,
    temperature: conversational ? (liquid ? 0.1 : 0.3) : 0,
    top_k: liquid ? 50 : 20, top_p: liquid ? 1 : 0.8,
    // Avoid inherited penalties discouraging repeated field names/facts.
    presence_penalty: 0, repeat_penalty: conversational && liquid ? 1.1 : 1 };
}
