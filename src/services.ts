// The AI services SuperAgent can use, and their models.
//
// Claude is reached through Anthropic's own API. Every other service is reached
// through the "chat completions" format that most AI companies accept; its
// models are read from the service with your key, so new ones appear by themselves.

export type ServiceId = 'anthropic' | 'mistral' | 'openai' | 'gemini' | 'openrouter' | 'custom';

export type Service = {
  id: ServiceId;
  name: string; // in Settings
  short: string; // above answers and in the panel's header
  help: string; // where to get a key
  placeholder: string;
  prefer: string[]; // models picked first when this service is chosen, if the service offers them
};

export const SERVICES: Service[] = [
  {id: 'anthropic', name: 'Claude (Anthropic)', short: 'Claude', help: 'Make a key at console.anthropic.com under API keys.', placeholder: 'sk-ant-…', prefer: []},
  {
    id: 'mistral',
    name: 'Mistral',
    short: 'Mistral',
    help: 'Make a key at console.mistral.ai under API keys.',
    placeholder: 'Mistral API key',
    prefer: ['mistral-large-latest', 'mistral-medium-latest', 'mistral-small-latest'],
  },
  {id: 'openai', name: 'OpenAI', short: 'OpenAI', help: 'Make a key at platform.openai.com under API keys.', placeholder: 'sk-…', prefer: []},
  {id: 'gemini', name: 'Google Gemini', short: 'Gemini', help: 'Make a key at aistudio.google.com (Get API key).', placeholder: 'AIza…', prefer: []},
  {
    id: 'openrouter',
    name: 'OpenRouter',
    short: 'OpenRouter',
    help: "Make a key at openrouter.ai under Keys. One key reaches many companies' models, paid from one account.",
    placeholder: 'sk-or-…',
    prefer: [],
  },
  {
    id: 'custom',
    name: 'Another service',
    short: 'AI',
    help: 'Any service that accepts OpenAI-style chat requests. Give its web address (it usually ends in /v1) and a key.',
    placeholder: 'API key',
    prefer: [],
  },
];

export function service(id: ServiceId): Service {
  return SERVICES.find(s => s.id === id) ?? SERVICES[0];
}

/** A model to use: which service, and the model's name there. */
export type Choice = {service: ServiceId; model: string};

export const CLAUDE_MODELS = [
  {id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', blurb: 'Quick and capable. Best for most things.'},
  {id: 'claude-opus-5-5', name: 'Opus 5.5', blurb: 'The deepest thinker. Slower, costs more.'},
  {id: 'claude-haiku-5-5', name: 'Haiku 5.5', blurb: 'The fastest and cheapest. Fine for simple asks.'},
];

export const DEFAULT_CHAT: Choice = {service: 'anthropic', model: 'claude-sonnet-5-5'};
export const DEFAULT_MAKER: Choice = {service: 'anthropic', model: 'claude-opus-5-5'};

/** The model's name for people: "Sonnet 5.5", "mistral-large-latest". */
export function modelName(c: Choice): string {
  if (c.service === 'anthropic') return CLAUDE_MODELS.find(m => m.id === c.model)?.name ?? c.model;
  return c.model;
}

/** Who answers, for labels: "Claude · Sonnet 5.5", "Mistral · mistral-large-latest". */
export function speaker(c: Choice): string {
  return `${service(c.service).short} · ${modelName(c)}`;
}

const NOT_CHAT = /(embed|moderation|tts|transcribe|whisper|audio|realtime|speech|image-gen|imagen|dall-e|ocr|search|aqa|live|computer-use|codestral-embed)/i;

/**
 * The models worth offering from a service's list: ones that can chat, see
 * pictures (the page is sent as one) and use tools, where the service says so.
 */
export function usableModels(id: ServiceId, raw: string): string[] {
  let data: any[] = [];
  try {
    const j = JSON.parse(raw);
    data = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : Array.isArray(j?.models) ? j.models : [];
  } catch {
    return [];
  }
  const ids: string[] = [];
  for (const m of data) {
    const mid = String(m?.id ?? m?.name ?? '').replace(/^models\//, '');
    if (!mid) continue;
    if (id === 'mistral') {
      const c = m.capabilities;
      if (c && (c.completion_chat === false || c.function_calling === false || c.vision === false)) continue;
    } else if (id === 'openrouter') {
      const inputs: string[] = m.architecture?.input_modalities ?? [];
      const params: string[] = m.supported_parameters ?? [];
      if (!inputs.includes('image') || !params.includes('tools')) continue;
    } else if (id === 'openai') {
      if (!/^(gpt|o\d|chatgpt)/i.test(mid)) continue;
    } else if (id === 'gemini') {
      if (!/gemini/i.test(mid)) continue;
    }
    if (id !== 'openrouter' && NOT_CHAT.test(mid)) continue;
    if (!ids.includes(mid)) ids.push(mid);
  }
  return ids.sort((a, b) => a.localeCompare(b));
}

/** The model to start with when a service is chosen. */
export function firstChoice(id: ServiceId, models: string[], forMaking: boolean): string {
  if (id === 'anthropic') return (forMaking ? DEFAULT_MAKER : DEFAULT_CHAT).model;
  for (const p of service(id).prefer) if (models.includes(p)) return p;
  return '';
}
