// The AI services SuperAgent can use, and their models.
//
// Claude is reached through Anthropic's own API. The others are reached through
// the "chat completions" format most AI companies accept; their models are read
// from the service with your key, so new ones appear by themselves.

export type ServiceId = 'anthropic' | 'mistral' | 'openai' | 'gemini' | 'xai' | 'openrouter';

export type Service = {
  id: ServiceId;
  name: string; // in Settings
  short: string; // above answers and in the panel's header
  help: string; // where to get a key
  placeholder: string;
  prefer: string[]; // models picked first when this service is chosen, if the service offers them
  maxPictures?: number; // the most pictures the service takes in one request, if it has a limit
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
    maxPictures: 8,
  },
  {
    id: 'openai',
    name: 'OpenAI (ChatGPT)',
    short: 'OpenAI',
    help: 'Make a key at platform.openai.com under API keys. A ChatGPT subscription does not include the API: it is paid separately.',
    placeholder: 'sk-…',
    prefer: ['gpt-5.1', 'gpt-5', 'gpt-5-mini', 'gpt-4.1', 'gpt-4o'],
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    short: 'Gemini',
    help: 'Make a key at aistudio.google.com (Get API key). There is a free allowance.',
    placeholder: 'AIza…',
    prefer: ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-pro-latest', 'gemini-2.5-pro'],
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    short: 'Grok',
    help: 'Make a key at console.x.ai under API keys.',
    placeholder: 'xai-…',
    prefer: ['grok-4', 'grok-4-latest', 'grok-4-fast'],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    short: 'OpenRouter',
    help: "Make a key at openrouter.ai under Keys. One key reaches many companies' models (DeepSeek, Llama, Qwen and more), paid from one account.",
    placeholder: 'sk-or-…',
    prefer: ['openai/gpt-5', 'google/gemini-2.5-flash'],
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

/** The model behind a label made by `speaker`, if SuperAgent still offers it. */
export function fromSpeaker(label: string): Choice | null {
  const cut = label.indexOf(' · ');
  if (cut < 0) return null;
  const who = label.slice(0, cut);
  const name = label.slice(cut + 3);
  const sv = SERVICES.find(x => x.short === who);
  if (!sv || !name) return null;
  if (sv.id !== 'anthropic') return {service: sv.id, model: name};
  const m = CLAUDE_MODELS.find(x => x.name === name || x.id === name);
  return m ? {service: 'anthropic', model: m.id} : null;
}

/** Tokens one request used, as the service counted them. */
export type Usage = {in: number; out: number; cacheRead: number; cacheWrite: number};

/**
 * What answers cost: dollars for requests whose price is known (Claude), and
 * the tokens of those whose price isn't (Mistral: its prices differ by model
 * and change, so only its tokens are counted).
 */
export type Spent = {usd: number; tokens: number};

/** Claude's prices in dollars per million tokens: input, output, cached input read back. */
const CLAUDE_PRICES: Record<string, [number, number, number]> = {
  'claude-sonnet-5-5': [2, 10, 0.1],
  'claude-opus-5-5': [4, 20, 0.2],
  'claude-haiku-5-5': [0.1, 0.5, 0.01],
};

/**
 * Roughly what showing `pages` page pictures adds to each question, in words:
 * a page picture is about 2,500 tokens of input. Empty when the price isn't known.
 */
export function pagesCost(c: Choice, pages: number): string {
  const p = c.service === 'anthropic' ? CLAUDE_PRICES[c.model] : undefined;
  if (!p) return '';
  const usd = (pages * 2500 * p[0]) / 1e6;
  return usd < 0.005 ? 'under $0.01' : `about $${usd.toFixed(2)}`;
}

/** What one request cost. */
export function spentOn(c: Choice, u: Usage | undefined): Spent | undefined {
  if (!u) return undefined;
  const tokens = u.in + u.out + u.cacheRead + u.cacheWrite;
  if (!tokens) return undefined;
  let p = c.service === 'anthropic' ? CLAUDE_PRICES[c.model] : undefined;
  if (!p) return {usd: 0, tokens};
  // Haiku costs more for a prompt over 100,000 tokens.
  if (c.model === 'claude-haiku-5-5' && u.in + u.cacheRead + u.cacheWrite > 100000) p = [0.5, 2.5, 0.05];
  // Writing to the cache costs a quarter more than plain input.
  return {usd: (u.in * p[0] + u.cacheWrite * p[0] * 1.25 + u.cacheRead * p[2] + u.out * p[1]) / 1e6, tokens: 0};
}

export function addSpent(a: Spent | undefined, b: Spent | undefined): Spent | undefined {
  if (!a || !b) return a ?? b;
  return {usd: a.usd + b.usd, tokens: a.tokens + b.tokens};
}

/** "about $0.02", "3,400 tokens", or both for a chat that used both services. */
export function spentLabel(x: Spent): string {
  const parts: string[] = [];
  if (x.usd > 0) parts.push(x.usd < 0.005 ? 'under $0.01' : `about $${x.usd.toFixed(2)}`);
  if (x.tokens > 0) parts.push(`${Math.round(x.tokens).toLocaleString('en-US')} tokens`);
  return parts.join(' + ');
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
      // OpenRouter says what each model takes and can do.
      const inputs: string[] = m.architecture?.input_modalities ?? [];
      const params: string[] = m.supported_parameters ?? [];
      if (!inputs.includes('image') || !params.includes('tools')) continue;
    } else if (id === 'openai') {
      if (!/^(gpt|o\d|chatgpt)/i.test(mid) || /image|codex|instruct|davinci|babbage|nano-banana/i.test(mid)) continue;
    } else if (id === 'gemini') {
      if (!/^gemini/i.test(mid) || /image|tts|embedding|nano-banana/i.test(mid)) continue;
    } else if (id === 'xai') {
      if (!/^grok/i.test(mid) || /image|imagine|video/i.test(mid)) continue;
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
