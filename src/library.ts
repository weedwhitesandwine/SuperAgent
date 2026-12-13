// Looking things up on the tablet for the AI: finding notebooks and documents
// by name, reading any notebook's pages, and searching or reading the PDF or
// book that is open now. The open book's text is read once and kept in the
// plugin's private folder while that book stays open (see flushBookText).
import {PluginCommAPI, PluginDocAPI, PluginFileAPI, PluginNoteAPI} from 'sn-plugin-lib';
import {Agent} from './native';
import {homeDir, madeThere, picturesDir, stamp} from './store';

const SHARED = '/storage/emulated/0';
/** The folders the AI may look in. MyStyle (templates, plugin data) is left out. */
const ROOTS = ['Note', 'Document', 'INBOX', 'EXPORT'];
/** At most this many lookups for one question; then the AI answers with what it has. */
export const MAX_LOOKUPS = 15;
const NOTEBOOK_PAGES = 6; // pages of a notebook per lookup (they go as pictures)
const DOC_PAGES = 10; // pages of the open document per lookup
const DOC_PICTURES = 4;
const PAGE_CHARS = 6000;
const HITS = 30;

export const LOOKUP_TOOLS = [
  {
    name: 'find_files',
    description:
      "Find notebooks, PDFs and books on the tablet whose name or folder contains all of the given words (case ignored). Searches the Note, Document, INBOX and EXPORT folders. Matches names only, not what's written inside.",
    input_schema: {
      type: 'object',
      properties: {words: {type: 'array', items: {type: 'string'}, description: 'Words that must all appear in the file name or its folder path.'}},
      required: ['words'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_folder',
    description: 'List what is in a folder on the tablet: subfolders, notebooks (.note), PDFs, books and other files, with when each last changed. Use "" for the top level.',
    input_schema: {
      type: 'object',
      properties: {folder: {type: 'string', description: 'e.g. "Note", "Note/03 Work", "Document". "" lists the top level.'}},
      required: ['folder'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_notebook',
    description: `Read pages of any notebook (.note) on the tablet, open or not. Each written page comes as a picture (plus any typed text on it). Pages already attached to the conversation are not sent again: read those where they were attached. Blank pages are skipped. At most ${NOTEBOOK_PAGES} pages per call; the result says how many pages the notebook has.`,
    input_schema: {
      type: 'object',
      properties: {
        path: {type: 'string', description: 'The notebook, as find_files or list_folder gave it, e.g. "Note/03 Work/Work note.note".'},
        first_page: {type: 'integer', description: 'First page to read, from 1.'},
        last_page: {type: 'integer', description: `Last page to read (at most ${NOTEBOOK_PAGES - 1} after first_page).`},
      },
      required: ['path', 'first_page', 'last_page'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_document',
    description:
      'Search the whole of the PDF or book that is open on screen now for words, and get the passages that contain them with their page numbers. Matches the start of words, case ignored, so "die" finds "died" and "dying" but "death" needs its own term. Give several ways of saying it. Only works on the open document; the first search of a long book takes a while as its text is read.',
    input_schema: {
      type: 'object',
      properties: {terms: {type: 'array', items: {type: 'string'}, description: 'Words or short phrases; a passage matching any of them is returned.'}},
      required: ['terms'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_document',
    description: `Read pages of the PDF or book that is open on screen now: the printed text of each page, plus any handwriting on it. At most ${DOC_PAGES} pages per call. Set pictures to true to see the pages as well (for diagrams, tables or layout; at most ${DOC_PICTURES}).`,
    input_schema: {
      type: 'object',
      properties: {
        first_page: {type: 'integer', description: 'First page, from 1, as the tablet numbers them.'},
        last_page: {type: 'integer'},
        pictures: {type: 'boolean'},
      },
      required: ['first_page', 'last_page', 'pictures'],
      additionalProperties: false,
    },
  },
];

export const LOOKUP_NAMES = new Set(LOOKUP_TOOLS.map(t => t.name));

/** The lookups that reach beyond what is open on screen; Settings can switch them off. */
export const ELSEWHERE = new Set(['find_files', 'list_folder', 'read_notebook']);

/** The lookups to offer: all of them, or only those for the open PDF or book. */
export function lookupTools(elsewhere: boolean) {
  return elsewhere ? LOOKUP_TOOLS : LOOKUP_TOOLS.filter(t => !ELSEWHERE.has(t.name));
}

const LOOKUP_GUIDE = [
  'Besides what you are shown, you can look things up on the tablet:',
  '- find_files and list_folder find notebooks and documents by name; read_notebook reads the pages of any notebook.',
  '- search_document searches the whole of the PDF or book open on screen (for "what else does this book say about…"), and read_document reads its pages.',
  'You can read notebooks anywhere, but only the PDF or book that is open: for another one, say which and ask them to open it. Scanned PDFs (pages that are only pictures) have no text to search.',
  `Look things up only when the question reaches beyond what you've been shown, and keep it to what the question needs (at most ${MAX_LOOKUPS} lookups a question). Search works on words: try several ways of saying something. When you use what you found, say where it is (notebook and page, or the page of the book).`,
].join('\n');

const OPEN_ONLY_GUIDE = [
  'Besides what you are shown, you can look things up in the PDF or book open on screen: search_document searches the whole of it (for "what else does this book say about…"), and read_document reads its pages. Scanned PDFs (pages that are only pictures) have no text to search.',
  'The person has switched off looking in their other notebooks and folders: you cannot open them. If a question needs one, say so, and that Settings has the switch.',
  `Look things up only when the question reaches beyond what you've been shown (at most ${MAX_LOOKUPS} lookups a question). Search works on words: try several ways of saying something. When you use what you found, say which page it is on.`,
].join('\n');

export function lookupGuide(elsewhere: boolean): string {
  return elsewhere ? LOOKUP_GUIDE : OPEN_ONLY_GUIDE;
}

// ---- small helpers ------------------------------------------------------------

function got(res: any): any {
  if (res && typeof res === 'object' && 'success' in res) {
    if (!res.success) throw new Error(res.error?.message ?? 'the tablet refused');
    return res.result;
  }
  return res;
}

/** "Note/03 Work/x.note" or a full path → a full path inside the allowed folders, or null. */
function fullPath(p: string): string | null {
  let rel = (p || '').trim().replace(/^\/+/, '');
  if (rel.startsWith(SHARED.slice(1) + '/')) rel = rel.slice(SHARED.length);
  rel = rel.replace(/^\/+/, '').replace(/\/+$/, '');
  if (rel.split('/').some(part => part === '..' || part === '.')) return null;
  if (rel && !ROOTS.some(r => rel === r || rel.startsWith(r + '/'))) return null;
  return rel ? `${SHARED}/${rel}` : SHARED;
}

const shortPath = (full: string) => full.replace(SHARED + '/', '');
const fileName = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const DOCS = /\.(pdf|epub|txt|docx?|cbz|fb2|mobi|azw3?)$/i;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function kindOf(name: string, dir: boolean): string {
  if (dir) return 'folder';
  if (/\.note$/i.test(name)) return 'notebook';
  if (/\.mark$/i.test(name)) return '';
  if (DOCS.test(name)) return 'document';
  return 'file';
}

async function openFile(): Promise<string> {
  try {
    return (got(await PluginCommAPI.getCurrentFilePath()) as string) || '';
  } catch {
    return '';
  }
}

/** The open PDF or book, or an error saying none is open. */
async function openDocument(): Promise<string> {
  const f = await openFile();
  if (!f || /\.note$/i.test(f)) throw new Error('No PDF or book is open on screen now: only the open one can be searched or read. Ask them to open it.');
  return f;
}

// ---- the open document's text, kept while it stays open ------------------------

type BookText = {file: string; modified: number; total: number; pages: string[]; at: number};

async function bookDir(): Promise<string> {
  const d = (await homeDir()) + 'booktext/';
  await Agent.makeDir(d);
  return d;
}

function keyOf(file: string): string {
  let h = 5381;
  for (let i = 0; i < file.length; i++) h = ((h * 33) ^ file.charCodeAt(i)) >>> 0;
  return h.toString(36) + '-' + fileName(file).replace(/[^A-Za-z0-9]+/g, '_').slice(0, 40) + '.json';
}

async function modifiedOf(file: string): Promise<number> {
  const dir = file.slice(0, file.lastIndexOf('/'));
  const e = (await Agent.listDir(dir).catch(() => [])).find(x => x.name === fileName(file));
  return e?.modified ?? 0;
}

/**
 * Delete saved book text for every file except `keep` (all of it with no
 * argument). Called when the plugin loads (the tablet started), whenever a
 * button opens the panel, and before a search, so a book's text lasts only
 * while that book is the one open.
 */
export async function flushBookText(keep?: string): Promise<void> {
  try {
    const dir = await bookDir();
    const mine = keep ? keyOf(keep) : '';
    for (const n of await Agent.list(dir)) if (n !== mine) await Agent.remove(dir + n);
  } catch {
    // nothing saved, or the folder can't be read: nothing to do
  }
}

/** Bytes of saved book text. */
export async function bookTextSize(): Promise<number> {
  try {
    return await Agent.size(await bookDir());
  } catch {
    return 0;
  }
}

/** The open document's text, page by page, read once and kept while it stays open. */
async function bookText(file: string, progress: (m: string) => void, stopped: () => boolean): Promise<BookText> {
  await flushBookText(file);
  const total = (got(await PluginDocAPI.getCurrentTotalPages()) as number) || 0;
  if (!total) throw new Error('The tablet did not say how many pages the open document has.');
  const modified = await modifiedOf(file);
  const path = (await bookDir()) + keyOf(file);
  try {
    const raw = await Agent.readText(path);
    const saved: BookText | null = raw ? JSON.parse(raw) : null;
    if (saved && saved.file === file && saved.modified === modified && saved.total === total) return saved;
  } catch {
    // unreadable: read it again
  }
  const pages: string[] = [];
  const started = Date.now();
  for (let p = 0; p < total; p++) {
    if (stopped()) throw new Error('Stopped.');
    if (p % 10 === 0) progress(`Reading the text of ${fileName(file)}: page ${p + 1} of ${total}…`);
    let t = '';
    try {
      t = ((got(await PluginDocAPI.getCurrentDocText(p)) as string) || '').trim();
    } catch {
      // a page the tablet can't give text for: leave it empty
    }
    pages.push(t);
    if (p === 0 && (await openFile()) !== file) throw new Error('The open document changed while it was being read.');
  }
  const book: BookText = {file, modified, total, pages, at: Date.now()};
  await Agent.writeText(path, JSON.stringify(book));
  console.log(`[SuperAgent] book text: ${total} pages in ${((Date.now() - started) / 1000).toFixed(1)} s, ${fileName(file)}`);
  return book;
}

/** The kinds of element the tablet's handwriting recognition takes: strokes and text boxes. Given any other, it refuses the lot. */
const READABLE = new Set([0, 500, 501, 502]);
/** The tablet can take half a minute over a full page; the picture says the same, so don't wait that long. */
const RECOGNISE_MS = 8000;

/**
 * The tablet's own reading of the handwriting among `els`, or '' if there is
 * none, it fails or it takes too long. Never throws: the page's picture goes
 * to the AI either way.
 */
async function recognised(els: any[], path: string, page: number): Promise<string> {
  try {
    const ink = els.filter(e => READABLE.has(e?.type));
    if (!ink.length) return '';
    const size = got(await PluginFileAPI.getPageSize(path, page));
    if (!size?.width) return '';
    let over = false; // answered or given up on: the other side of the race does nothing more
    const reading = PluginCommAPI.recognizeElements(ink, size).then(
      r => {
        if (over) return '';
        over = true;
        try {
          return got(r);
        } catch {
          return '';
        }
      },
      () => '',
    );
    const t = await Promise.race([
      reading,
      Agent.sleep(RECOGNISE_MS).then(() => {
        if (over) return '';
        over = true;
        PluginCommAPI.cancelRecognize().catch(() => undefined);
        return '';
      }),
    ]);
    return typeof t === 'string' ? t.trim() : '';
  } catch {
    return '';
  }
}

/** One page, if anything is written on it: a small picture and the tablet's reading of it. */
async function readPage(path: string, page: number, maxSide: number): Promise<{picture?: string; text?: string} | null> {
  let els: any[] = [];
  try {
    const r = got(await PluginFileAPI.getElements(page, path));
    els = Array.isArray(r) ? r : [];
    if (els.length === 0) return null; // only the template: nothing written yet
    const typed = els
      .map(e => e?.textBox?.textContentFull)
      .filter(t => typeof t === 'string' && t.trim())
      .join('\n');
    // No handwriting recognition here: on the tablet it takes up to 8 s a page,
    // often fails, and the AI reads the picture better anyway.
    const name = `look-${stamp()}.png`;
    const png = (await picturesDir()) + name;
    let picture: string | undefined;
    try {
      await madeThere(name, png, async tmp => {
        const res: any = await PluginFileAPI.generateNotePng({notePath: path, page, times: 1, pngPath: tmp, type: 1});
        if (res && res.success === false) throw new Error(res.error?.message ?? 'page picture failed');
      });
      await Agent.shrink(png, maxSide);
      picture = png;
    } catch {
      // no picture: the recognised text still goes
    }
    const text = typed.slice(0, 4000);
    return picture || text ? {picture, text: text || undefined} : null;
  } catch {
    return null;
  } finally {
    for (const e of els) {
      try {
        e?.recycle ? e.recycle() : PluginCommAPI.recycleElement(e?.uuid);
      } catch {}
    }
  }
}

// ---- the lookups ----------------------------------------------------------------

export type Lookup = {content: any[] | string; isError?: boolean; looked: string};

async function findFiles(words: string[]): Promise<Lookup> {
  const want = words.map(w => w.toLowerCase().trim()).filter(Boolean);
  if (!want.length) return {content: 'Give at least one word.', isError: true, looked: 'Find: (nothing)'};
  const hits: string[] = [];
  let folders = 0;
  const walk = async (dir: string, depth: number) => {
    if (hits.length >= 60 || depth > 8 || folders > 400) return;
    folders++;
    const entries = await Agent.listDir(dir).catch(() => []);
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = `${dir}/${e.name}`;
      const kind = kindOf(e.name, e.dir);
      if (!kind) continue;
      const hay = shortPath(full).toLowerCase();
      if (want.every(w => hay.includes(w)) && hits.length < 60) hits.push(`${shortPath(full)} (${kind}${e.dir ? '' : `, changed ${day(e.modified)}`})`);
      if (e.dir) await walk(full, depth + 1);
    }
  };
  for (const r of ROOTS) await walk(`${SHARED}/${r}`, 0);
  const looked = `Looked for files named “${want.join(' ')}”`;
  return {content: hits.length ? hits.join('\n') : `Nothing on the tablet has all of these in its name: ${want.join(', ')}.`, looked};
}

async function listFolder(folder: string): Promise<Lookup> {
  const full = fullPath(folder);
  if (!full) return {content: `Only these folders can be looked in: ${ROOTS.join(', ')}.`, isError: true, looked: `Listed ${folder}`};
  if (full === SHARED) return {content: ROOTS.map(r => `${r}/ (folder)`).join('\n'), looked: 'Listed the top folders'};
  const entries = (await Agent.listDir(full).catch(() => [])).filter(e => !e.name.startsWith('.') && kindOf(e.name, e.dir));
  entries.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
  const lines = entries.slice(0, 200).map(e => `${shortPath(full)}/${e.name}${e.dir ? '/' : ''} (${kindOf(e.name, e.dir)}${e.dir ? '' : `, changed ${day(e.modified)}`})`);
  if (entries.length > 200) lines.push(`…and ${entries.length - 200} more.`);
  return {content: lines.length ? lines.join('\n') : `${shortPath(full)} is empty or doesn't exist.`, looked: `Listed ${shortPath(full)}`};
}

const range = (a: number, b: number) => (a === b ? `p${a}` : `p${a}–${b}`);

/** Pages already attached to the conversation, by full path and page (from 0): read them there, not again. */
export type Attached = (file: string, page: number) => boolean;

async function readNotebook(path: string, first: number, last: number, stopped: () => boolean, progress: (m: string) => void, attached: Attached): Promise<Lookup> {
  const full = fullPath(path);
  if (!full || !/\.note$/i.test(full)) return {content: 'That is not a notebook (.note) in Note, Document, INBOX or EXPORT.', isError: true, looked: `Read ${path}`};
  if (!(await Agent.exists(full))) return {content: `There is no notebook at ${shortPath(full)}. Use find_files to find it.`, isError: true, looked: `Read ${path}`};
  if (full === (await openFile())) await PluginNoteAPI.saveCurrentNote().catch(() => undefined); // fresh ink is in memory until saved
  const n = got(await PluginFileAPI.getNoteTotalPageNum(full).catch(() => null));
  const total = typeof n === 'number' && n > 0 ? n : 1;
  const a = Math.max(1, Math.min(first || 1, total));
  const b = Math.max(a, Math.min(last || a, total, a + NOTEBOOK_PAGES - 1));
  const name = fileName(full).replace(/\.note$/i, '');
  const out: any[] = [{type: 'text', text: `${shortPath(full)} has ${total} page${total === 1 ? '' : 's'}. Pages ${a}–${b}:`}];
  for (let p = a; p <= b; p++) {
    if (stopped()) throw new Error('Stopped.');
    if (attached(full, p - 1)) {
      out.push({type: 'text', text: `Page ${p}: already attached to the conversation above; read it there.`});
      continue;
    }
    progress(`Reading ${name}, page ${p} of ${total}…`);
    const pg = await readPage(full, p - 1, 1200);
    if (!pg) {
      out.push({type: 'text', text: `Page ${p}: blank.`});
      continue;
    }
    out.push({type: 'text', text: `Page ${p}:`});
    if (pg.picture) out.push({type: 'image', source: {type: 'base64', media_type: 'image/png', data: 'file:' + pg.picture}});
    if (pg.text) out.push({type: 'text', text: `(Typed on the page: ${pg.text})`});
  }
  return {content: out, looked: `Read ${name} ${range(a, b)}`};
}

/** Where each term starts a word in `text` (lower case). */
function matches(lower: string, term: string): number[] {
  const at: number[] = [];
  for (let i = lower.indexOf(term); i >= 0 && at.length < 50; i = lower.indexOf(term, i + 1)) {
    const before = i > 0 ? lower[i - 1] : ' ';
    if (!/[\p{L}\p{N}]/u.test(before)) at.push(i);
  }
  return at;
}

async function searchDocument(terms: string[], stopped: () => boolean, progress: (m: string) => void): Promise<Lookup> {
  const want = terms.map(t => t.toLowerCase().trim()).filter(Boolean);
  const file = await openDocument();
  const name = fileName(file);
  const looked = `Searched ${name} for ${want.map(t => `“${t}”`).join(', ')}`;
  if (!want.length) return {content: 'Give at least one term.', isError: true, looked};
  const book = await bookText(file, progress, stopped);
  progress(`Searching ${name}…`);
  const counts: Record<string, number> = {};
  const passages: Array<{page: number; from: number; to: number}> = [];
  const pagesHit = new Set<number>();
  let blank = 0;
  book.pages.forEach((text, i) => {
    if (!text) {
      blank++;
      return;
    }
    const lower = text.toLowerCase();
    const spots: number[] = [];
    for (const t of want) {
      const at = matches(lower, t);
      counts[t] = (counts[t] ?? 0) + at.length;
      spots.push(...at);
    }
    if (!spots.length) return;
    pagesHit.add(i + 1);
    spots.sort((x, y) => x - y);
    for (const s of spots) {
      const from = Math.max(0, s - 280);
      const to = Math.min(text.length, s + 320);
      const last = passages[passages.length - 1];
      if (last && last.page === i + 1 && from <= last.to) last.to = Math.max(last.to, to);
      else passages.push({page: i + 1, from, to});
    }
  });
  const head = [
    `${name}: ${book.total} pages${blank ? ` (${blank} with no text, e.g. pictures or scans)` : ''}.`,
    `Matches: ${want.map(t => `${t} ${counts[t] ?? 0}`).join(', ')}, on ${pagesHit.size} page${pagesHit.size === 1 ? '' : 's'}.`,
  ];
  if (!passages.length) return {content: head.join('\n'), looked: `${looked}: nothing found`};
  const shown = passages.slice(0, HITS);
  const body = shown.map(x => {
    const t = book.pages[x.page - 1];
    return `[page ${x.page}] ${x.from > 0 ? '…' : ''}${t.slice(x.from, x.to).replace(/\s+/g, ' ').trim()}${x.to < t.length ? '…' : ''}`;
  });
  if (passages.length > HITS) {
    const rest = Array.from(new Set(passages.slice(HITS).map(x => x.page)));
    body.push(`(${passages.length - HITS} more passages, on pages ${rest.join(', ')}: read them with read_document, or narrow the terms.)`);
  }
  return {content: [...head, '', ...body].join('\n'), looked: `${looked}: ${pagesHit.size} page${pagesHit.size === 1 ? '' : 's'}`};
}

async function readDocument(first: number, last: number, pictures: boolean, stopped: () => boolean, progress: (m: string) => void): Promise<Lookup> {
  const file = await openDocument();
  const name = fileName(file);
  const total = (got(await PluginDocAPI.getCurrentTotalPages()) as number) || 0;
  if (!total) throw new Error('The tablet did not say how many pages the open document has.');
  const a = Math.max(1, Math.min(first || 1, total));
  const b = Math.max(a, Math.min(last || a, total, a + DOC_PAGES - 1));
  const saved = await (async () => {
    try {
      const raw = await Agent.readText((await bookDir()) + keyOf(file));
      const bt: BookText | null = raw ? JSON.parse(raw) : null;
      return bt && bt.file === file && bt.total === total ? bt : null;
    } catch {
      return null;
    }
  })();
  const out: any[] = [{type: 'text', text: `${name} has ${total} pages. Pages ${a}–${b}:`}];
  let pics = 0;
  const scr = pictures ? await Agent.screen() : null;
  for (let p = a; p <= b; p++) {
    if (stopped()) throw new Error('Stopped.');
    progress(`Reading ${name}, page ${p}…`);
    let text = saved?.pages[p - 1] ?? '';
    if (!saved) {
      try {
        text = ((got(await PluginDocAPI.getCurrentDocText(p - 1)) as string) || '').trim();
      } catch {
        text = '';
      }
    }
    const ink = await handwriting(file, p - 1);
    const parts = [`Page ${p}:`, text ? text.slice(0, PAGE_CHARS) + (text.length > PAGE_CHARS ? ' …' : '') : '(no text on this page)'];
    if (ink) parts.push(`Handwriting on this page (the tablet's reading): ${ink}`);
    out.push({type: 'text', text: parts.join('\n')});
    if (pictures && scr && pics < DOC_PICTURES) {
      const pname = `doc-${stamp()}.png`;
      const png = (await picturesDir()) + pname;
      const size = {width: Math.min(5120, Math.round(scr.width)), height: Math.min(5120, Math.round(scr.height))};
      const made = await madeThere(pname, png, async tmp => got(await PluginDocAPI.generateCurrentDocImage(p - 1, tmp, size, 0))).catch(() => null);
      if (made) {
        await Agent.shrink(png, 1400).catch(() => undefined);
        out.push({type: 'image', source: {type: 'base64', media_type: 'image/png', data: 'file:' + png}});
        pics++;
      }
    }
  }
  return {content: out, looked: `Read ${name} ${range(a, b)}${pics ? ' (with pictures)' : ''}`};
}

/** Handwriting on one page of a document, as the tablet reads it, or ''. */
async function handwriting(file: string, page: number): Promise<string> {
  let els: any[] = [];
  try {
    const r = got(await PluginFileAPI.getElements(page, file));
    els = Array.isArray(r) ? r : [];
    if (!els.length) return '';
    return (await recognised(els, file, page)).slice(0, 2000);
  } catch {
    return '';
  } finally {
    for (const e of els) {
      try {
        e?.recycle ? e.recycle() : PluginCommAPI.recycleElement(e?.uuid);
      } catch {}
    }
  }
}

/** Run one lookup the AI asked for. Never throws: failures go back to the AI as errors. */
export async function runLookup(block: any, stopped: () => boolean, progress: (m: string) => void, attached: Attached = () => false): Promise<Lookup> {
  const i = block.input ?? {};
  const t0 = Date.now();
  try {
    let r: Lookup;
    if (block._broken_input !== undefined) r = {content: 'The request was incomplete. Try again.', isError: true, looked: block.name};
    else if (block.name === 'find_files') r = await findFiles(Array.isArray(i.words) ? i.words : []);
    else if (block.name === 'list_folder') r = await listFolder(String(i.folder ?? ''));
    else if (block.name === 'read_notebook') r = await readNotebook(String(i.path ?? ''), Number(i.first_page), Number(i.last_page), stopped, progress, attached);
    else if (block.name === 'search_document') r = await searchDocument(Array.isArray(i.terms) ? i.terms : [], stopped, progress);
    else if (block.name === 'read_document') r = await readDocument(Number(i.first_page), Number(i.last_page), !!i.pictures, stopped, progress);
    else r = {content: `There is no tool called ${block.name}.`, isError: true, looked: block.name};
    console.log(`[SuperAgent] lookup ${block.name} ${((Date.now() - t0) / 1000).toFixed(1)} s: ${r.looked}`);
    return r;
  } catch (e: any) {
    const why = e?.message ?? String(e);
    if (why === 'Stopped.') throw e;
    return {content: why, isError: true, looked: `${block.name} failed: ${why}`};
  }
}
