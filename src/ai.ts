// Turning a chat into a request for the chosen AI service, and streaming the answer back.
//
// Chats are kept in one shape (Claude's: text, thinking and tool_use blocks, and
// tool_result blocks). For Claude they are sent as they are; for every other
// service they are converted to the chat-completions format on the way out, and
// the Java side converts the answer back.
import {EmitterSubscription} from 'react-native';
import {lookupGuide, lookupTools} from './library';
import {onDone, onFail, onText, Agent} from './native';
import {Choice, service, ServiceId, Usage} from './services';
import {Attachment, Chat, Settings, stamp, Turn} from './store';

export type Starter = {label: string; ask: string};

/** The ready-made questions an empty chat offers, until the person edits them. */
export const STANDARD_STARTERS: Starter[] = [
  {label: 'Summarise', ask: 'Summarise this in a few lines.'},
  {label: 'Explain', ask: 'Explain this simply, for someone new to the subject.'},
  {label: 'Type it up', ask: 'Transcribe my handwriting into clean text. Keep my headings, lists and order; mark anything you cannot read as [?].'},
  {label: 'Action items', ask: 'List the things to do in this as a short checklist.'},
  {label: 'Check it', ask: 'Check this for mistakes: facts, spelling, sums and reasoning. Say briefly what is wrong and how to fix it.'},
  {label: 'Make notes', ask: 'Make me a typed notebook of notes on this.'},
];

/** What the AI can make on the tablet. The work itself is done by the "making" model. */
export const TOOLS = [
  {
    name: 'make_notebook',
    description:
      'Make a new typed notebook on the Supernote, saved in its INBOX folder. Use it only when the person asks for a notebook (or notes, a study sheet or a checklist to keep). Anything else they ask you to write, such as an essay, a summary, a letter or a plan, you write in your answer: they can save any answer as a notebook themselves. A writer composes the pages from your brief and this conversation (including any pages shown and looked up), so put everything that matters into the brief, written in the person’s language. When the notebook is made from pages, it keeps all their content unless the person asks for a summary: say "summary" in the brief only if they did.',
    input_schema: {
      type: 'object',
      properties: {
        title: {type: 'string', description: 'A short title for the notebook.'},
        brief: {type: 'string', description: 'What the notebook should contain: purpose, sections, depth, length, and anything from the conversation to include.'},
      },
      required: ['title', 'brief'],
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
  {
    name: 'make_template',
    description:
      "Design a page template (a background to write on: lined or dotted paper, a planner page, a form, a tracker, a layout) and save it among the Supernote's own templates. Use it only when the person asks for a template, a planner page or a page layout.",
    input_schema: {
      type: 'object',
      properties: {
        title: {type: 'string', description: 'A short name for the template.'},
        brief: {type: 'string', description: 'What the page is for and what should be on it: sections, labels, lines or grid, spacing, any wording.'},
      },
      required: ['title', 'brief'],
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
];

export type Effort = 'low' | 'medium' | 'high';

/** How long Claude thinks before answering. Settings saved before "Balanced" existed only say thorough or not. */
export function effortOf(s: Settings): Effort {
  return s.effort ?? (s.thorough ? 'high' : 'low');
}

const NOTES_AS = {note: 'typed notebooks (.note)', md: 'Markdown files (.md)', txt: 'plain text files (.txt)', pdf: 'PDFs'};

function systemText(s: Settings, c: Choice): string {
  const who = c.service === 'anthropic' ? 'Claude' : 'an AI assistant';
  const parts = [
    `You are ${who}, open in a panel beside the page on a Supernote, an e-ink tablet people write on with a pen and read PDFs and books on.`,
    'Pictures you are shown are the page on screen or pages the person attached (often handwriting, sometimes a document page) or a question the person wrote by hand. Read handwriting carefully; if a word is unclear, give your best reading and say it is uncertain rather than guessing silently.',
    'Your answer is read on a black-and-white e-ink screen about half the tablet wide. Keep answers as short as the question allows. Use plain Markdown: short paragraphs, headings, lists and bold. Avoid tables wider than three columns, emoji and images.',
    'You can make typed notebooks and page templates on the tablet with your tools, but only when the person asks for a notebook or a template. Write everything else (essays, summaries, letters, plans) in your answer. After making something, say in a sentence what you made.',
    `The person has chosen to keep notes as ${NOTES_AS[s.notesAs ?? 'note']}: make_notebook saves them that way, in INBOX. When you tell them what you made, call it that.`,
    'When you translate something, put the translation itself between <translation> and </translation> tags, each on its own line: only the translated text, exactly as it should appear on the page (no reading aids, notes or labels inside). Everything else in your answer stays outside the tags. Use the tags only for translations. They are hidden from the person, who can then put just the translation on the page.',
    lookupGuide(s.lookElsewhere),
  ];
  if (s.glossary.trim())
    parts.push(`Words this person uses (names, projects, acronyms, jargon). Where handwriting is unclear, prefer these readings:\n${s.glossary.trim()}`);
  if (s.aboutMe.trim()) parts.push(`About the person you are helping, in their words:\n${s.aboutMe.trim()}`);
  return parts.join('\n\n');
}

function picture(path: string) {
  return {type: 'image', source: {type: 'base64', media_type: 'image/png', data: 'file:' + path}};
}

/** `textOnly`: pages already read into text go as that text, without their picture. */
function userContent(t: Extract<Turn, {role: 'user'}>, textOnly = false): any[] {
  const out: any[] = [];
  const notes: string[] = [];
  let writing: Attachment | undefined;
  for (const a of t.attached) {
    if (a.kind === 'writing') {
      writing = a;
      continue;
    }
    if (a.kind === 'page' && a.file) out.push({type: 'text', text: `${a.picked ? 'Attached' : 'On screen'}: page ${(a.page ?? 0) + 1} of ${a.file.replace('/storage/emulated/0/', '')}`});
    if (a.picture && !(textOnly && a.transcribed)) out.push(picture(a.picture));
    if (a.text) {
      const tag = a.kind === 'selection' ? 'selected_text' : a.kind === 'lasso' ? 'lassoed_text' : 'page_text';
      const which = a.kind === 'page' && a.page !== undefined ? ` page="${a.page + 1}"${a.transcribed ? ' read_from="picture"' : ''}` : '';
      notes.push(`<${tag}${which}>\n${a.text}\n</${tag}>`);
    }
    if (a.links?.length) {
      const how = 'To see what a linked notebook says, read it with read_notebook (the page given, if any). A linked PDF or book can be read only once it is open on screen. Web addresses cannot be opened from here.';
      notes.push(`<lassoed_links>\n${a.links.join('\n')}\n</lassoed_links>\n${how}`);
    }
  }
  if (notes.length) out.push({type: 'text', text: notes.join('\n\n')});
  if (writing?.picture) {
    out.push({type: 'text', text: 'My question, written by hand:'});
    out.push(picture(writing.picture));
  }
  const ask = t.text.trim();
  if (ask) out.push({type: 'text', text: ask});
  else if (!writing) out.push({type: 'text', text: 'What do you make of this?'});
  return out;
}

export type Msg = {role: 'user' | 'assistant'; content: any[]};

function push(messages: Msg[], role: Msg['role'], content: any[]) {
  if (!content.length) return;
  const last = messages[messages.length - 1];
  // A question whose answer failed has no reply; the next one joins it, so roles alternate.
  if (last && last.role === role) last.content = last.content.concat(content);
  else messages.push({role, content});
}

/** The chat exactly as the chat model saw it: thinking, tool calls and results included. */
function chatMessages(chat: Chat): Msg[] {
  const messages: Msg[] = [];
  for (const t of chat.turns) {
    if (t.role === 'user') push(messages, 'user', userContent(t));
    else if (t.role === 'assistant') push(messages, 'assistant', t.blocks);
    else push(messages, 'user', t.results);
  }
  return messages;
}

/** What the AI looked up (pages read, passages found), as plain content for the model that makes things. */
function lookedUp(t: Extract<Turn, {role: 'tool'}>): any[] {
  const out: any[] = [];
  for (const r of t.results) {
    if (r?.is_error || !Array.isArray(r?.content) && typeof r?.content !== 'string') continue;
    const parts: any[] = typeof r.content === 'string' ? [{type: 'text', text: r.content}] : r.content.filter((p: any) => p?.type === 'text' || p?.type === 'image');
    if (parts.some(p => p.type === 'image' || (p.text ?? '').length > 40)) out.push(...parts);
  }
  return out.length ? [{type: 'text', text: 'Looked up during the conversation:'}, ...out] : [];
}

/** The chat as plain questions and answers, plus what was looked up, for the model that makes things. */
export function plainMessages(chat: Chat, textOnly = false): Msg[] {
  const messages: Msg[] = [];
  for (const t of chat.turns) {
    if (t.role === 'user') push(messages, 'user', userContent(t, textOnly));
    else if (t.role === 'assistant' && t.text.trim()) push(messages, 'assistant', [{type: 'text', text: t.text}]);
    else if (t.role === 'tool') push(messages, 'user', lookedUp(t));
  }
  return messages;
}

/** A request ready to send: which service, and the body. */
export type Request = {service: ServiceId; body: object};

// ---- Claude ---------------------------------------------------------------------

function claudeBase(model: string, effort: Effort): any {
  const req: any = {
    model,
    max_tokens: 16000,
    stream: true,
    output_config: {effort},
    cache_control: {type: 'ephemeral'}, // follow-ups reuse the pages already sent
  };
  // If a safety check declines on Sonnet or Opus, let the API retry on a model
  // it picks instead of leaving the answer empty. Haiku has no such fallback.
  if (!/haiku/i.test(model)) req.fallbacks = 'default';
  return req;
}

// ---- the chat-completions format ----------------------------------------------

type ChatMsg = {role: 'system' | 'user' | 'assistant' | 'tool'; content: any; tool_calls?: any[]; tool_call_id?: string; name?: string};

const asFunctions = (tools: Array<{name: string; description: string; input_schema: object}>) =>
  tools.map(t => ({type: 'function', function: {name: t.name, description: t.description, parameters: t.input_schema}}));

/** Some services accept only short letters-and-digits ids for tool calls; make a steady one from any id. */
function shortId(id: string): string {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < id.length; i++) {
    h1 = Math.imul(h1 ^ id.charCodeAt(i), 16777619) >>> 0;
    h2 = Math.imul(h2 + id.charCodeAt(i), 2246822519) >>> 0;
  }
  let out = '';
  for (let i = 0; i < 9; i++) {
    const h = i < 5 ? h1 : h2;
    out += abc[(h >>> ((i % 5) * 6)) % abc.length];
  }
  return out;
}

/** Claude-shaped parts (text, pictures) as chat-completions parts. */
function asParts(content: any[]): any[] {
  return content.map(p =>
    p.type === 'image' ? {type: 'image_url', image_url: {url: p.source.data}} : {type: 'text', text: p.text ?? ''},
  );
}

function add(out: ChatMsg[], m: ChatMsg) {
  const last = out[out.length - 1];
  // A failed answer leaves a gap; keep the order every service accepts.
  if (last?.role === 'tool' && m.role === 'user') out.push({role: 'assistant', content: 'I could not finish that answer.'});
  const prev = out[out.length - 1];
  if (prev && prev.role === m.role && m.role === 'user') {
    prev.content = prev.content.concat(m.content);
    return;
  }
  if (prev && prev.role === m.role && m.role === 'assistant' && !prev.tool_calls) {
    prev.content = [prev.content, m.content].filter(Boolean).join('\n\n');
    if (m.tool_calls) prev.tool_calls = m.tool_calls;
    return;
  }
  out.push(m);
}

function completionMessages(system: string, turns: Turn[], withTools: boolean, textOnly = false): ChatMsg[] {
  const out: ChatMsg[] = [{role: 'system', content: system}];
  const names: Record<string, string> = {};
  for (const t of turns) {
    if (t.role === 'user') add(out, {role: 'user', content: asParts(userContent(t, textOnly))});
    else if (t.role === 'assistant') {
      const text = t.blocks.length ? t.blocks.filter(b => b.type === 'text').map(b => b.text).join('') : t.text;
      const calls = withTools
        ? t.blocks
            .filter(b => b.type === 'tool_use')
            .map(b => {
              names[b.id] = b.name;
              return {id: shortId(b.id), type: 'function', function: {name: b.name, arguments: JSON.stringify(b.input ?? {})}};
            })
        : [];
      if (!text.trim() && !calls.length) continue;
      add(out, calls.length ? {role: 'assistant', content: text, tool_calls: calls} : {role: 'assistant', content: text});
    } else if (!withTools) {
      const looked = lookedUp(t);
      if (looked.length) add(out, {role: 'user', content: asParts(looked)});
    } else if (withTools) {
      // A tool's answer can only be text here: pages looked up as pictures follow
      // the tool answers as one message of their own.
      const pictures: any[] = [];
      for (const r of t.results) {
        let content: string;
        if (typeof r.content === 'string') content = r.content;
        else {
          const parts: any[] = Array.isArray(r.content) ? r.content : [];
          content = parts.filter(p => p?.type === 'text').map(p => p.text).join('\n');
          for (const p of parts) if (p?.type === 'image') pictures.push({type: 'image_url', image_url: {url: p.source.data}});
          if (parts.some(p => p?.type === 'image')) content += '\n(The page pictures follow in the next message.)';
        }
        out.push({role: 'tool', tool_call_id: shortId(r.tool_use_id), name: names[r.tool_use_id] ?? '', content});
      }
      if (pictures.length) out.push({role: 'user', content: [{type: 'text', text: 'The page pictures from the lookups above, in order:'}, ...pictures]});
    }
  }
  return out;
}

/** The start of a chat-completions request. Every service but Mistral sends token counts only when asked. */
function completionBase(c: Choice): any {
  const base: any = {model: c.model, stream: true};
  if (c.service !== 'mistral') base.stream_options = {include_usage: true};
  return base;
}

/**
 * The most pictures a model takes in one request, as its service last told us
 * ("exceeds the maximum allowed of N"). Learned, not written in: if the service
 * raises its limit, the next refusal (or none) says so.
 */
const pictureLimits: Record<string, number> = {};
const limitKey = (svc: string, model: string) => `${svc}/${model}`;
export function pictureLimit(c: Choice): number | undefined {
  return pictureLimits[limitKey(c.service, c.model)];
}

/**
 * Keep only the newest `max` pictures; older ones become a short note, so the request is accepted.
 * Newest = last: walked from the end of each message too, so it drops the same pictures
 * transcribePages reads into text (oldest first), also when one question holds them all.
 */
function capTo(messages: ChatMsg[], max: number | undefined): ChatMsg[] {
  if (!max) return messages;
  let seen = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!Array.isArray(m.content)) continue;
    const parts = m.content.slice();
    for (let j = parts.length - 1; j >= 0; j--) {
      if (parts[j]?.type !== 'image_url') continue;
      seen++;
      if (seen > max) parts[j] = {type: 'text', text: '(An earlier page picture is left out here: the service takes only a few pictures per request. Its transcription, if any, is in the page text.)'};
    }
    m.content = parts;
  }
  return messages;
}

function capPictures(messages: ChatMsg[], c: Choice): ChatMsg[] {
  return capTo(messages, pictureLimit(c));
}

/** A refusal for too many pictures, and the limit it gives, e.g. Mistral's "exceeds the maximum allowed of 8". */
function pictureLimitIn(message: string): number | undefined {
  // Only a count of images, never a size ("image exceeds the maximum of 5 MB" must not match).
  const msg = message || '';
  const m = /number of images[^.]*?maximum allowed of (\d+)\b(?!\s*(?:[kKmM]?B|bytes|px|pixels))/i.exec(msg) || /(?:at most|maximum of|up to) (\d+) images\b/i.exec(msg);
  const n = m ? parseInt(m[1], 10) : NaN;
  return n > 0 ? n : undefined;
}

const TRANSCRIBE_SYSTEM =
  'You transcribe handwritten notebook pages. Write out everything on each page, faithfully and in full: every word, number, list item, heading and arrow, in the original language and order, without summarising, correcting or adding anything. Describe a drawing or diagram in one short line in square brackets. Write crossed-out text as ~~text~~. Where a word cannot be read, write [?].';

/** One request reading a few page pictures into text; the answer has a "### Page k" heading before each page. */
export function transcribeRequest(c: Choice, pages: Array<{label: string; picture: string}>, glossary: string): Request {
  const system = TRANSCRIBE_SYSTEM + (glossary.trim() ? `\n\nWords this person uses (prefer these readings where handwriting is unclear):\n${glossary.trim()}` : '');
  const content: any[] = [];
  pages.forEach((p, i) => {
    content.push({type: 'text', text: `Page ${i + 1} (${p.label}):`});
    content.push({type: 'image_url', image_url: {url: 'file:' + p.picture}});
  });
  content.push({type: 'text', text: `Transcribe these ${pages.length} pages. Before each, write a line "### Page k" (k from 1 to ${pages.length}), then its text.`});
  return {service: c.service, body: {...completionBase(c), messages: [{role: 'system', content: system}, {role: 'user', content}]}};
}

/** Split a transcription answer back into its pages (index 0 = page 1); a page with no heading is ''. */
export function splitTranscript(text: string, count: number): string[] {
  const out: string[] = new Array(count).fill('');
  const parts = text.split(/^\s*#{1,4}\s*Page\s+(\d+)\b.*$/im);
  for (let i = 1; i < parts.length; i += 2) {
    const k = parseInt(parts[i], 10) - 1;
    if (k >= 0 && k < count) out[k] = (out[k] ? out[k] + '\n' : '') + parts[i + 1].trim();
  }
  if (count === 1 && !out[0]) out[0] = text.trim();
  return out;
}

// ---- requests ---------------------------------------------------------------------

/** `noMoreLookups`: the lookups for this question are used up, so the AI must answer now. */
export function chatRequest(chat: Chat, s: Settings, noMoreLookups = false): Request {
  const c = s.model;
  const system = systemText(s, c);
  if (c.service === 'anthropic') {
    const body: any = {...claudeBase(c.model, effortOf(s)), system, tools: [...TOOLS, ...lookupTools(s.lookElsewhere)], messages: chatMessages(chat)};
    if (noMoreLookups) body.tool_choice = {type: 'none'};
    return {service: c.service, body};
  }
  const body: any = {...completionBase(c), messages: capPictures(completionMessages(system, chat.turns, true), c), tools: asFunctions([...TOOLS, ...lookupTools(s.lookElsewhere)])};
  if (noMoreLookups) body.tool_choice = 'none';
  return {service: c.service, body};
}

/** For the model that makes things: the chat as plain questions and answers, plus the job. */
export function makerRequest(s: Settings, system: string, chat: Chat, job: string, format?: {schema: object}, textOnly = false): Request {
  const c = s.maker;
  if (c.service === 'anthropic') {
    const messages = plainMessages(chat, textOnly);
    push(messages, 'user', [{type: 'text', text: job}]);
    // Whole notebooks are long, and thinking comes out of the same allowance.
    const body: any = {...claudeBase(c.model, 'high'), max_tokens: 32000, system, messages};
    if (format) body.output_config = {...body.output_config, format: {type: 'json_schema', schema: format.schema}};
    return {service: c.service, body};
  }
  const messages = completionMessages(system, chat.turns, false, textOnly);
  add(messages, {role: 'user', content: [{type: 'text', text: job}]});
  const body: any = {...completionBase(c), messages: capPictures(messages, c)};
  if (format) body.response_format = {type: 'json_schema', json_schema: {name: 'page_template', schema: format.schema, strict: true}};
  return {service: c.service, body};
}

export type StreamResult =
  | {ok: true; blocks: any[]; text: string; stop: string | null; usage?: Usage}
  | {ok: false; message: string; stopped: boolean; status: number; pictureLimit?: number};

export type Running = {id: string; done: Promise<StreamResult>; stop(): void};

/** The token counts a service sent with its answer, in either service's wording. */
function usageOf(raw: string): Usage | undefined {
  try {
    const u = JSON.parse(raw || '{}');
    const n = (v: any) => (typeof v === 'number' && v > 0 ? v : 0);
    const usage = {
      in: n(u.input_tokens) || n(u.prompt_tokens),
      out: n(u.output_tokens) || n(u.completion_tokens),
      cacheRead: n(u.cache_read_input_tokens),
      cacheWrite: n(u.cache_creation_input_tokens),
    };
    return usage.in + usage.out + usage.cacheRead + usage.cacheWrite ? usage : undefined;
  } catch {
    return undefined;
  }
}

/** After "too many requests", wait this long (ms) before each new try; then give up. */
const RETRY_WAITS = [3000, 8000, 20000];

/**
 * Send one request; `onChunk` gets the answer text so far as it arrives. On a
 * too-many-pictures refusal the limit is learned and the newest that many are
 * sent again; with `noCap`, it fails instead (with `pictureLimit`) so the caller
 * can first read the other pages into text.
 */
export function stream(req: Request, onChunk?: (sofar: string) => void, noCap = false): Running {
  const who = service(req.service).short;
  const id = stamp();
  let text = '';
  let tries = 0;
  let learnedOnce = false;
  let waiting: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const subs: EmitterSubscription[] = [];
  let finish: (r: StreamResult) => void = () => undefined;
  const send = () =>
    Agent.ask(id, req.service, JSON.stringify(req.body)).catch((err: any) =>
      finish({ok: false, message: err?.message ?? String(err), stopped: false, status: 0}),
    );
  const done = new Promise<StreamResult>(resolve => {
    finish = (r: StreamResult) => {
      if (waiting) clearTimeout(waiting);
      waiting = null;
      subs.forEach(x => x.remove());
      resolve(r);
    };
    subs.push(
      onText(e => {
        if (e.id !== id) return;
        text += e.chunk;
        onChunk?.(text);
      }),
      onDone(e => {
        if (e.id !== id) return;
        let blocks: any[] = [];
        try {
          blocks = JSON.parse(e.content);
        } catch {
          blocks = [{type: 'text', text}];
        }
        const visible = blocks.filter(b => b.type === 'text').map(b => b.text).join('');
        finish({ok: true, blocks, text: visible || text, stop: e.stop, usage: usageOf(e.usage)});
      }),
      onFail(e => {
        if (e.id !== id) return;
        // Too many pictures: learn the limit the service gives, keep the newest that many, send again once.
        const body: any = req.body;
        const limit = e.status === 400 && !text && !learnedOnce && req.service !== 'anthropic' ? pictureLimitIn(e.message) : undefined;
        if (limit && noCap) {
          pictureLimits[limitKey(req.service, body.model)] = limit;
          console.log(`[SuperAgent] ${req.service}/${body.model} takes at most ${limit} pictures`);
          finish({ok: false, message: e.message, stopped: false, status: e.status, pictureLimit: limit});
          return;
        }
        if (limit && Array.isArray(body.messages)) {
          learnedOnce = true;
          pictureLimits[limitKey(req.service, body.model)] = limit;
          capTo(body.messages, limit);
          send();
          return;
        }
        // Too many requests at once: wait and try again, as long as nothing has been shown yet.
        if (e.status === 429 && !text && !stopped && tries < RETRY_WAITS.length) {
          waiting = setTimeout(() => {
            waiting = null;
            if (!stopped) send();
          }, RETRY_WAITS[tries++]);
          return;
        }
        finish({ok: false, message: friendly(e.status, e.message, who, req.service), stopped: e.status === -1, status: e.status});
      }),
    );
    send();
  });
  const stop = () => {
    stopped = true;
    if (waiting) finish({ok: false, message: 'Stopped.', stopped: true, status: -1});
    else Agent.stop(id);
  };
  return {id, done, stop};
}

function friendly(status: number, message: string, who: string, id: ServiceId): string {
  if (status === -1) return 'Stopped.';
  // Mistral also answers 401 when a free plan's monthly allowance is used up.
  if (status === 401 && id === 'mistral')
    return 'Mistral refused the request: either the API key is wrong, or the free monthly allowance is used up. Check both at console.mistral.ai.';
  if (status === 401 || status === 403) return `${who} did not accept the API key. Check it in Settings.`;
  if (status === 402) return `The ${who} account is out of credit.`;
  if (status === 429) return 'Still too many requests after trying again, or the account is out of credit. Try again in a minute.';
  if (status === 529 || status === 503) return `${who} is busy right now. Try again in a moment.`;
  if (status === 404 || /invalid model|model.*(not found|does not exist)/i.test(message)) return `${who} doesn't know that model (${message}). Choose another in Settings.`;
  if (status === 0 && /UnknownHost|ConnectException|SocketTimeout/i.test(message)) return `No connection to ${who}. Is Wi-Fi on?`;
  return message || 'Something went wrong.';
}

/** A short title for the chat list. */
export function titleFor(question: string, attached: Attachment[], starters: Starter[], file = ''): string {
  const starter = starters.find(x => x.ask === question);
  // "Summarise" alone says nothing in the chat list or as a notebook's name: add what it was about.
  const about = (file.split('/').pop() ?? '').replace(/\.[^.]+$/, '').trim();
  const q = starter ? (about ? `${starter.label} – ${about}` : starter.label) : question.replace(/\s+/g, ' ').trim();
  const t = q || (attached.some(a => a.kind === 'writing') ? 'Handwritten question' : attached[0]?.label ?? 'Chat');
  return t.length > 60 ? t.slice(0, 58).trimEnd() + '…' : t;
}
