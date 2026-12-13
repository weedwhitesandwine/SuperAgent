// Settings and chats, kept as JSON in the plugin's own folder on the tablet.
import {PluginManager} from 'sn-plugin-lib';
import {Agent} from './native';
import {Choice, DEFAULT_CHAT, DEFAULT_MAKER, SERVICES, ServiceId, Spent} from './services';

// ---- where things live ------------------------------------------------------

let home = '';

/**
 * The plugin's private folder, with a trailing slash. It is outside the
 * plugin's installation folder, which every update replaces.
 */
export async function homeDir(): Promise<string> {
  if (home) return home;
  const d = await Agent.dataDir();
  await moveFromInstallFolder(d);
  home = d;
  return home;
}

/**
 * Earlier versions kept everything in the installation folder: bring settings,
 * chats, pictures and the starter notebook across once, pointing the chats at
 * the pictures' new place.
 */
async function moveFromInstallFolder(to: string): Promise<void> {
  try {
    const raw = (await PluginManager.getPluginDirPath()) || '';
    if (!raw) return;
    const from = raw.endsWith('/') ? raw : raw + '/';
    if (from === to || (await Agent.exists(to + 'settings.json')) || !(await Agent.exists(from + 'settings.json'))) return;
    for (const n of await Agent.list(from)) if (n.startsWith('starter-')) await Agent.copyFile(from + n, to + n);
    for (const sub of ['pictures/', 'chats/']) {
      await Agent.makeDir(to + sub);
      for (const n of await Agent.list(from + sub)) {
        if (sub === 'chats/' && n.endsWith('.json')) {
          const text = await Agent.readText(from + sub + n);
          if (text) await Agent.writeText(to + sub + n, text.split(from).join(to));
        } else await Agent.copyFile(from + sub + n, to + sub + n);
      }
    }
    await Agent.copyFile(from + 'settings.json', to + 'settings.json');
  } catch {
    // nothing to bring across, or it can't be read: start afresh
  }
}

/**
 * The tablet only writes pictures and notebooks for a plugin inside the
 * plugin's installation folder; they are made here, then moved to homeDir.
 */
export async function workDir(): Promise<string> {
  const raw = (await PluginManager.getPluginDirPath()) || '';
  if (!raw) throw new Error("The plugin's folder could not be found.");
  const d = (raw.endsWith('/') ? raw : raw + '/') + 'work/';
  await Agent.makeDir(d);
  return d;
}

/** Make a file with `make` in the work folder, then move it to `dest`. */
export async function madeThere(name: string, dest: string, make: (tmp: string) => Promise<unknown>): Promise<string> {
  const tmp = (await workDir()) + name;
  try {
    await make(tmp);
    if (!(await Agent.exists(tmp))) throw new Error('The tablet did not write ' + name);
    await Agent.copyFile(tmp, dest);
    return dest;
  } finally {
    await Agent.remove(tmp).catch(() => undefined);
  }
}

export async function picturesDir(): Promise<string> {
  const d = (await homeDir()) + 'pictures/';
  await Agent.makeDir(d);
  return d;
}

/** Where a key file can be dropped for people who can't paste on the tablet. */
export const KEY_FILE = '/storage/emulated/0/MyStyle/Plugins/SuperAgent/key.txt';

export function stamp(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// ---- settings ---------------------------------------------------------------

export type Settings = {
  model: Choice; // answers in the chat
  maker: Choice; // makes notebooks and templates
  models: Partial<Record<ServiceId, string[]>>; // each service's usable models, as last read
  starters: Array<{label: string; ask: string}> | null; // null = the standard ones
  thorough: boolean; // false = quick answers (kept for settings saved before `effort`)
  effort?: 'low' | 'medium' | 'high'; // how long Claude thinks: quick, balanced, thorough
  lookElsewhere: boolean; // the AI may open other notebooks and look through folders
  notesAs?: NotesFormat; // what Save as notebook and made notes are written as (unset: a notebook)
  glossary: string; // the person's own words, to help read their handwriting
  side: 'left' | 'right';
  share: number; // part of the screen width the panel takes
  large: boolean; // large text, as older versions saved it
  textSize?: TextSize; // when unset: large if `large`, else small
  aboutMe: string;
};

export type TextSize = 'small' | 'medium' | 'large';

/** Notes made from an answer: a typed notebook, a Markdown file, a plain text file or a PDF. */
export type NotesFormat = 'note' | 'md' | 'txt' | 'pdf';

/** The text size in use. */
export function textSizeOf(s: Settings): TextSize {
  return s.textSize ?? (s.large ? 'large' : 'small');
}

const DEFAULTS: Settings = {model: DEFAULT_CHAT, maker: DEFAULT_MAKER, models: {}, starters: null, thorough: false, side: 'right', share: 0.5, large: false, aboutMe: '', lookElsewhere: false, glossary: ''};

let settings: Settings | null = null;

export async function loadSettings(): Promise<Settings> {
  if (settings) return settings;
  let saved: Partial<Settings> = {};
  try {
    const raw = await Agent.readText((await homeDir()) + 'settings.json');
    if (raw) saved = JSON.parse(raw);
  } catch {
    // unreadable settings: start from the defaults
  }
  settings = {...DEFAULTS, ...saved};
  // Services that were dropped (OpenAI, Gemini, OpenRouter, another service): back to the defaults.
  const ok = (c: Choice | undefined) => !!c && SERVICES.some(x => x.id === c.service);
  if (!ok(settings.model)) settings.model = DEFAULT_CHAT;
  if (!ok(settings.maker)) settings.maker = DEFAULT_MAKER;
  settings.models = Object.fromEntries(Object.entries(settings.models ?? {}).filter(([id]) => SERVICES.some(x => x.id === id)));
  delete (settings as any).customBase;
  return settings;
}

export async function saveSettings(change: Partial<Settings>): Promise<Settings> {
  const next = {...(await loadSettings()), ...change};
  settings = next;
  await Agent.writeText((await homeDir()) + 'settings.json', JSON.stringify(next, null, 1));
  return next;
}

// ---- chats --------------------------------------------------------------------

/** Something shown to the AI with a question: the page, a lassoed bit, selected text. */
export type Attachment = {
  kind: 'page' | 'lasso' | 'selection' | 'writing';
  label: string; // shown on its chip, e.g. "Page 4"
  picture?: string; // a PNG in the pictures folder
  text?: string; // typed or recognised text that goes with it
  rect?: {left: number; top: number; right: number; bottom: number}; // lasso, page pixels
  links?: string[]; // lasso: where lassoed links lead, in words
  file?: string; // page: which file and page (0-based) it shows
  page?: number;
  transcribed?: boolean; // its picture was read into `text` because the service takes too few pictures
  picked?: boolean; // page: added with "+ This page" (not the page that comes along by itself)
};

export type Turn =
  | {role: 'user'; text: string; attached: Attachment[]; at: number}
  | {role: 'assistant'; blocks: any[]; text: string; model: string; at: number; note?: string; spent?: Spent}
  | {role: 'tool'; results: any[]; made: Made[]; looked?: string[]; at: number; spent?: Spent}; // spent: what making things cost

/** Every picture file a turn keeps: what was attached to a question, and pages the AI looked up. */
export function turnPictures(t: Turn): string[] {
  if (t.role === 'user') return t.attached.flatMap(a => (a.picture ? [a.picture] : []));
  if (t.role !== 'tool') return [];
  const out: string[] = [];
  for (const r of t.results) {
    if (!Array.isArray(r?.content)) continue;
    for (const part of r.content) {
      const data = part?.type === 'image' ? part.source?.data : null;
      if (typeof data === 'string' && data.startsWith('file:')) out.push(data.slice(5));
    }
  }
  return out;
}

/** Something the AI made on the tablet, shown in the chat with a way to open it. */
export type Made = {kind: 'notebook' | 'template'; title: string; path: string; failed?: string};

export type Chat = {
  id: string;
  title: string;
  app: 'NOTE' | 'DOC';
  file: string;
  page: number;
  created: number;
  updated: number;
  turns: Turn[];
};

const KEEP_CHATS = 30;

async function chatsDir(): Promise<string> {
  const d = (await homeDir()) + 'chats/';
  await Agent.makeDir(d);
  return d;
}

export async function saveChat(c: Chat): Promise<void> {
  c.updated = Date.now();
  await Agent.writeText((await chatsDir()) + c.id + '.json', JSON.stringify(c));
}

export async function loadChat(id: string): Promise<Chat | null> {
  try {
    const raw = await Agent.readText((await chatsDir()) + id + '.json');
    return raw ? (JSON.parse(raw) as Chat) : null;
  } catch {
    return null;
  }
}

export type ChatSummary = {id: string; title: string; file: string; updated: number};

/** Newest first. Old chats beyond the limit are removed, with their pictures. */
export async function listChats(): Promise<ChatSummary[]> {
  const dir = await chatsDir();
  const names = (await Agent.list(dir)).filter(n => n.endsWith('.json'));
  const all: Chat[] = [];
  for (const n of names) {
    const c = await loadChat(n.slice(0, -5));
    if (c) all.push(c);
  }
  all.sort((a, b) => b.updated - a.updated);
  for (const old of all.slice(KEEP_CHATS)) await deleteChat(old);
  await prunePictures(all.slice(0, KEEP_CHATS));
  return all.slice(0, KEEP_CHATS).map(c => ({id: c.id, title: c.title, file: c.file, updated: c.updated}));
}

/**
 * Pictures taken for a question that was never asked (the panel was closed
 * instead) belong to no chat: remove them once they are a day old.
 */
async function prunePictures(kept: Chat[]): Promise<void> {
  const used = new Set<string>();
  for (const c of kept) for (const t of c.turns) for (const p of turnPictures(t)) used.add(p);
  const dir = await picturesDir();
  const dayAgo = Date.now() - 24 * 3600 * 1000;
  for (const n of await Agent.list(dir)) {
    if (used.has(dir + n)) continue;
    const m = /-([0-9a-z]+)[0-9a-z]{4}\.png$/.exec(n);
    const t = m ? parseInt(m[1], 36) : NaN;
    if (t < dayAgo) await Agent.remove(dir + n);
  }
}

export async function deleteChat(c: Chat): Promise<void> {
  for (const t of c.turns) for (const p of turnPictures(t)) await Agent.remove(p);
  await Agent.remove((await chatsDir()) + c.id + '.json');
}

export async function deleteAllChats(): Promise<void> {
  const h = await homeDir();
  await Agent.remove(h + 'chats');
  await Agent.remove(h + 'pictures');
}
