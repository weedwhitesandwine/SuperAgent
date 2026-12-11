// Typed notebooks: Markdown laid out as text boxes (and a few pen lines) on
// pages the size of this tablet's screen, written into a new notebook in INBOX.
import {PluginCommAPI, PluginFileAPI} from 'sn-plugin-lib';
import {parse, plain} from './markdown';
import {Agent} from './native';
import {homeDir, loadSettings, madeThere} from './store';

export const INBOX = '/storage/emulated/0/INBOX';
export const TEMPLATES = '/storage/emulated/0/MyStyle/Plugins/SuperAgent/Templates';
const PLAIN_PAGE = 'style_white';

export type Size = {width: number; height: number};
type TextBox = {text: string; size: number; bold: boolean; italic: boolean; left: number; top: number; right: number; bottom: number};
type Ink = {points: Array<{x: number; y: number}>; grey: boolean; heavy: boolean};
export type Page = {texts: TextBox[]; ink: Ink[]};

/** A notebook page on this tablet is the size of its screen, upright. */
export async function pageSize(): Promise<Size> {
  const s = await Agent.screen();
  return {width: Math.min(s.width, s.height), height: Math.max(s.width, s.height)};
}

// ---- laying out -------------------------------------------------------------------

type Piece =
  | {k: 'text'; text: string; size: number; bold: boolean; italic: boolean; indent: number; gap: number; deco?: 'tick' | 'ticked' | 'quote'}
  | {k: 'rule'; gap: number};

function unmark(t: string): string {
  return t
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s.,;:!?)]|$)/g, '$1$2');
}

function pieces(title: string, md: string, body: number, step: number): Piece[] {
  const out: Piece[] = [];
  if (title.trim()) {
    out.push({k: 'text', text: title.trim(), size: Math.round(body * 1.5), bold: true, italic: false, indent: 0, gap: 0});
    out.push({k: 'rule', gap: body * 0.2});
  }
  const blocks = parse(md);
  // A leading "# Title" that repeats the title is dropped.
  if (blocks[0]?.k === 'h' && unmark(blocks[0].text).trim() === title.trim()) blocks.shift();
  for (const b of blocks) {
    switch (b.k) {
      case 'h': {
        const k = b.level === 1 ? 1.32 : b.level === 2 ? 1.18 : 1.06;
        out.push({k: 'text', text: unmark(b.text), size: Math.round(body * k), bold: true, italic: false, indent: 0, gap: body * 0.9});
        break;
      }
      case 'li': {
        const task = b.mark === '☐' || b.mark === '☑';
        const indent = b.depth * step + (task ? body * 1.15 : 0);
        const text = task ? unmark(b.text) : `${b.mark} ${unmark(b.text)}`;
        out.push({k: 'text', text, size: body, bold: false, italic: false, indent, gap: body * 0.15, deco: task ? (b.mark === '☑' ? 'ticked' : 'tick') : undefined});
        break;
      }
      case 'quote':
        out.push({k: 'text', text: unmark(b.text), size: body, bold: false, italic: true, indent: step * 0.7, gap: body * 0.4, deco: 'quote'});
        break;
      case 'code':
        out.push({k: 'text', text: b.text, size: Math.round(body * 0.86), bold: false, italic: false, indent: step * 0.5, gap: body * 0.4});
        break;
      case 'rule':
        out.push({k: 'rule', gap: body * 0.4});
        break;
      case 'table':
        b.rows.forEach((r, i) =>
          out.push({k: 'text', text: r.map(unmark).join('  ·  '), size: body, bold: i === 0, italic: false, indent: 0, gap: i === 0 ? body * 0.4 : body * 0.1}),
        );
        break;
      default:
        out.push({k: 'text', text: unmark(b.text), size: body, bold: false, italic: false, indent: 0, gap: body * 0.5});
    }
  }
  return out;
}

/** Split `text` at a word boundary near `fraction` of its length. */
function splitAt(text: string, fraction: number): [string, string] {
  const words = text.split(' ');
  const n = Math.max(1, Math.min(words.length - 1, Math.floor(words.length * fraction)));
  return [words.slice(0, n).join(' '), words.slice(n).join(' ')];
}

export async function layout(title: string, md: string, size: Size): Promise<Page[]> {
  const u = size.width / 1404; // designed on a Nomad page, scaled for a Manta
  const body = Math.round(38 * u);
  const m = {left: Math.round(150 * u), right: Math.round(size.width - 100 * u), top: Math.round(140 * u), bottom: Math.round(size.height - 130 * u)};
  const innerW = Math.round(70 * u); // a text box keeps some of its width as inner margin
  const pitch = 1.18;
  const queue = pieces(title, md, body, Math.round(44 * u));

  const pages: Page[] = [{texts: [], ink: []}];
  let y = m.top;
  const page = () => pages[pages.length - 1];

  while (queue.length) {
    const p = queue.shift()!;
    const fresh = y === m.top;
    const gap = fresh ? 0 : p.gap;
    if (p.k === 'rule') {
      const h = body * 0.7;
      if (y + gap + h > m.bottom) {
        pages.push({texts: [], ink: []});
        y = m.top;
        continue; // a rule at the top of a page says nothing
      }
      const ly = Math.round(y + gap + h / 2);
      page().ink.push({points: [{x: m.left, y: ly}, {x: m.right, y: ly}], grey: true, heavy: false});
      y += gap + h;
      continue;
    }
    // The tablet refuses a text box with no text (and with it the whole page).
    if (!p.text.trim()) continue;
    const width = m.right - m.left - p.indent;
    const [lines] = await Agent.measure([{text: p.text, size: p.size, bold: p.bold, width: width - innerW}]);
    const h = Math.ceil(lines * p.size * pitch + p.size * 0.5);
    const room = m.bottom - (y + gap);
    if (h > room) {
      const linesThatFit = Math.floor((room - p.size * 0.5) / (p.size * pitch));
      if (linesThatFit >= 3 && lines > 4) {
        // Long paragraph: fill this page, carry the rest over.
        const [a, b] = splitAt(p.text, linesThatFit / lines);
        // Text with too few spaces to split (one long word, code) moves to a new page whole.
        if (a.trim() && b.trim()) {
          queue.unshift({...p, text: a}, {...p, text: b, gap: 0});
          continue;
        }
      }
      if (!fresh) {
        pages.push({texts: [], ink: []});
        y = m.top;
        queue.unshift(p);
        continue;
      }
    }
    const top = Math.round(y + gap);
    const left = m.left + Math.round(p.indent);
    page().texts.push({text: p.text, size: p.size, bold: p.bold, italic: p.italic, left, top, right: m.right, bottom: top + h});
    if (p.deco === 'tick' || p.deco === 'ticked') {
      const sq = Math.round(p.size * 0.72);
      const x0 = left - Math.round(p.size * 1.0);
      const y0 = top + Math.round(p.size * 0.42);
      page().ink.push({
        points: [{x: x0, y: y0}, {x: x0 + sq, y: y0}, {x: x0 + sq, y: y0 + sq}, {x: x0, y: y0 + sq}, {x: x0, y: y0}],
        grey: false,
        heavy: true,
      });
      if (p.deco === 'ticked') page().ink.push({points: [{x: x0 + sq * 0.2, y: y0 + sq * 0.5}, {x: x0 + sq * 0.45, y: y0 + sq * 0.8}, {x: x0 + sq * 0.85, y: y0 + sq * 0.15}], grey: false, heavy: true});
    }
    if (p.deco === 'quote') {
      const bx = left - Math.round(18 * u);
      page().ink.push({points: [{x: bx, y: top + p.size * 0.3}, {x: bx, y: top + h - p.size * 0.3}], grey: true, heavy: true});
    }
    y = top + h;
  }
  return pages.filter((pg, i) => i === 0 || pg.texts.length || pg.ink.length);
}

// ---- writing the notebook ----------------------------------------------------------

function ok(res: any, step: string): any {
  if (res && typeof res === 'object' && 'success' in res) {
    if (!res.success) throw new Error(`${step}: ${res.error?.message ?? 'refused'}`);
    return res.result;
  }
  return res;
}

export function safeName(s: string): string {
  return (
    s
      .replace(/[\\/:*?"<>|\n\r\t]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 70) || 'SuperAgent'
  );
}

/** "name.ext" in `dir`, or "name 2.ext", "name 3.ext"… if taken. */
export async function freePath(dir: string, name: string, ext: string): Promise<string> {
  const base = safeName(name);
  for (let i = 1; i < 200; i++) {
    const p = `${dir}/${i === 1 ? base : `${base} ${i}`}.${ext}`;
    if (!(await Agent.exists(p))) return p;
  }
  return `${dir}/${base} ${Date.now()}.${ext}`;
}

async function elementsFor(pg: Page, pageNum: number, made: any[]): Promise<void> {
  for (const t of pg.texts) {
    const el: any = ok(await PluginCommAPI.createElement(500), 'text box');
    made.push(el);
    el.pageNum = pageNum;
    el.layerNum = 0;
    el.textBox = {
      textContentFull: t.text,
      textRect: {left: t.left, top: t.top, right: t.right, bottom: t.bottom},
      fontSize: t.size,
      // The tablet draws bold and italic only from the font file itself.
      fontPath: t.bold ? '/system/fonts/Roboto-Bold.ttf' : t.italic ? '/system/fonts/Roboto-Italic.ttf' : '/system/fonts/Roboto-Regular.ttf',
      textAlign: 0,
      textBold: t.bold ? 1 : 0,
      textItalics: t.italic ? 1 : 0,
      textFrameWidthType: 0,
      textFrameStyle: 0,
      textEditable: 0,
    };
  }
  for (const line of pg.ink) {
    const el: any = ok(await PluginCommAPI.createElement(0), 'pen line');
    made.push(el);
    el.pageNum = pageNum;
    el.layerNum = 0;
    el.thickness = line.heavy ? 600 : 300;
    el.stroke.penType = 10;
    el.stroke.penColor = line.grey ? 0x9d : 0x00;
    // Points every ~16 px along each straight run, so the pen draws it evenly.
    const pts: Array<{x: number; y: number}> = [];
    line.points.forEach((p, i) => {
      if (i > 0) {
        const a = line.points[i - 1];
        const n = Math.max(1, Math.floor(Math.hypot(p.x - a.x, p.y - a.y) / 16));
        for (let j = 1; j < n; j++) pts.push({x: a.x + ((p.x - a.x) * j) / n, y: a.y + ((p.y - a.y) * j) / n});
      }
      pts.push(p);
    });
    // Page pixels, as the tablet's library takes them since 0.1.66 (its older
    // pen-coordinate conversion now puts lines off the page).
    const px = pts.map(p => ({x: Math.round(p.x), y: Math.round(p.y)}));
    await el.stroke.points.setRange(0, px.length, px);
    await el.stroke.pressures.setRange(0, px.length, px.map(() => 2600));
  }
}

async function fill(path: string, pages: Page[], size: Size, progress?: (m: string) => void): Promise<void> {
  for (let i = 0; i < pages.length; i++) {
    progress?.(pages.length > 1 ? `Writing page ${i + 1} of ${pages.length}…` : 'Writing the page…');
    const made: any[] = [];
    try {
      await elementsFor(pages[i], i, made);
      if (made.length) ok(await PluginFileAPI.insertElements(path, i, made), `page ${i + 1}`);
    } finally {
      await Promise.all(made.map(e => e.recycle?.().catch?.(() => undefined)));
    }
  }
}

/** A blank one-page notebook the plugin keeps, for making notebooks while a PDF is open. */
async function starterPath(size: Size): Promise<string> {
  return `${await homeDir()}starter-${size.width}x${size.height}.note`;
}

/** Whether notebooks can be made while a PDF or book is open (the starter exists). */
export async function hasStarter(): Promise<boolean> {
  try {
    return await Agent.exists(await starterPath(await pageSize()));
  } catch {
    return false;
  }
}

/**
 * New notebooks can only be created while the Notes app is open, so the first
 * time the panel opens in a notebook a blank starter is made and kept.
 */
export async function keepStarter(): Promise<void> {
  try {
    const size = await pageSize();
    const p = await starterPath(size);
    if (await Agent.exists(p)) return;
    await madeThere(`starter-${size.width}x${size.height}.note`, p, async tmp =>
      ok(await PluginFileAPI.createNote({notePath: tmp, template: PLAIN_PAGE, mode: 0, isPortrait: true}), 'starter notebook'),
    );
  } catch {
    // tried; making a notebook from a PDF will explain what to do
  }
}

/**
 * Write `pages` into a new notebook `<INBOX>/<title>.note`; `template` is a
 * system template name or a PNG path for every page. Returns the new path.
 */
export async function writeNotebook(title: string, pages: Page[], size: Size, template = PLAIN_PAGE, progress?: (m: string) => void): Promise<string> {
  await Agent.makeDir(INBOX);
  const path = await freePath(INBOX, title, 'note');
  const made: any = await PluginFileAPI.createNote({notePath: path, template, mode: 0, isPortrait: true}).catch((e: any) => ({
    success: false,
    error: {message: String(e?.message ?? e)},
  }));
  try {
    if (made?.success === true) {
      for (let i = 1; i < pages.length; i++) ok(await PluginFileAPI.insertNotePage({notePath: path, page: i, template}), `add page ${i + 1}`);
      await fill(path, pages, size, progress);
      return path;
    }
    // Not in the Notes app (a PDF or book is open): start from the starter.
    const starter = await starterPath(size);
    if (!(await Agent.exists(starter))) {
      throw new Error('Open SuperAgent once inside any notebook first (tap its button there). After that it can make notebooks while you read PDFs and books.');
    }
    await Agent.copyFile(starter, path);
    if (pages.length === 1 && template === PLAIN_PAGE) {
      await fill(path, pages, size, progress);
      return path;
    }
    // More pages, or a template: pages can only be added with the notebook
    // open in the Notes app, so open it, then build it there.
    progress?.('Opening the new notebook…');
    await Agent.releaseFocus(); // so the tablet sees the notebook come to the front
    await Agent.sleep(300);
    // The file being read now, to go back to once the notebook is built.
    const back: any = await PluginCommAPI.getCurrentFilePath().catch(() => null);
    await PluginFileAPI.openFile(path, 0);
    const until = Date.now() + 15000;
    for (;;) {
      const cur: any = await PluginCommAPI.getCurrentFilePath().catch(() => null);
      if (cur?.result === path) break;
      if (Date.now() > until) throw new Error('The new notebook did not open.');
      await Agent.sleep(400);
    }
    for (let i = 0; i < pages.length; i++) ok(await PluginFileAPI.insertNotePage({notePath: path, page: i, template}), `add page ${i + 1}`);
    ok(await PluginFileAPI.removeNotePage(path, pages.length), 'remove the starter page');
    await fill(path, pages, size, progress);
    // Left open after being rebuilt underneath it, the notebook shows a broken
    // page count until it is reopened. Go back to what was being read; the new
    // notebook opens cleanly from the panel's Open button.
    const was: string = back?.result ?? '';
    if (was && was !== path) await PluginFileAPI.openFile(was, -1).catch(() => undefined);
    else await PluginFileAPI.openFile(path, 0).catch(() => undefined);
    return path;
  } catch (e) {
    await Agent.remove(path).catch(() => undefined);
    throw e;
  }
}

/** Markdown → a new typed notebook. */
export async function makeNotebook(title: string, md: string, progress?: (m: string) => void): Promise<string> {
  const size = await pageSize();
  progress?.('Laying out the pages…');
  const pages = await layout(title, md, size);
  return writeNotebook(title, pages, size, PLAIN_PAGE, progress);
}

/**
 * Notes from Markdown, in the format chosen in Settings: a typed notebook, a
 * Markdown file, a plain text file or a PDF, saved in INBOX. Returns the file's path.
 */
export async function saveNotes(title: string, md: string, progress?: (m: string) => void): Promise<string> {
  const as = (await loadSettings()).notesAs ?? 'note';
  if (as === 'note') return makeNotebook(title, md, progress);
  progress?.('Saving…');
  await Agent.makeDir(INBOX);
  const path = await freePath(INBOX, title, as);
  if (as === 'pdf') {
    // The notebook's layout pieces, at sizes for a 540 × 720 pt page.
    await Agent.makePdf(path, JSON.stringify(pieces(title, md.trim(), 12, 16)));
    return path;
  }
  const body = md.trim();
  // The AI is asked not to repeat the title as the first heading, so it goes on top here.
  const text = as === 'md' ? `# ${title}\n\n${body}\n` : `${title}\n\n${plain(body)}\n`;
  await Agent.writeText(path, text);
  return path;
}

/** What a saved file is, for the cards and messages that mention it. */
export function notesKind(path: string): string {
  return path.endsWith('.md') ? 'Markdown file' : path.endsWith('.txt') ? 'text file' : path.endsWith('.pdf') ? 'PDF' : 'notebook';
}

export async function openFile(path: string): Promise<void> {
  await Agent.releaseFocus().catch(() => undefined);
  // The SDK opens notebooks and documents only; text files go to the text reader.
  if (path.toLowerCase().endsWith('.txt')) await Agent.openText(path).catch(() => undefined);
  else await PluginFileAPI.openFile(path, 0).catch(() => undefined);
}
