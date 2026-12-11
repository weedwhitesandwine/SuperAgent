// Gathering what the AI gets to see: the page (as a picture, plus its text in a
// document), a lassoed piece of a note, or text selected in a document.
import {PluginCommAPI, PluginDocAPI, PluginFileAPI, PluginNoteAPI} from 'sn-plugin-lib';
import {Agent} from './native';
import {Attachment, madeThere, picturesDir, stamp} from './store';
import {Origin} from './session';

/** The SDK wraps most answers as {success, result, error}; take the result or throw. */
function got<T>(res: any, what: string): T {
  if (res && typeof res === 'object' && 'success' in res) {
    if (!res.success) throw new Error(`${what}: ${res.error?.message ?? 'failed'}`);
    return res.result as T;
  }
  return res as T;
}

async function maybe<T>(p: Promise<any>, what: string): Promise<T | null> {
  try {
    return got<T>(await p, what);
  } catch {
    return null;
  }
}

/** `p`, or nothing if the tablet hasn't answered within 3 seconds. */
function soon<T>(p: Promise<T>): Promise<T | null> {
  return Promise.race([p, Agent.sleep(3000).then(() => null)]);
}

/**
 * Ratta's PDF app stops taking ink once a plugin's text box has used the
 * keyboard (firmware 3.31.45, seen 10 Dec 2026): the pen still reaches the
 * tablet but draws nothing until the file is opened again. Notes are not
 * affected. Reopening the PDF on the same page brings the ink back; call this
 * after the keyboard closes. Does nothing in a note.
 */
export async function wakePdfInk(): Promise<void> {
  const file = await maybe<string>(PluginCommAPI.getCurrentFilePath(), 'current file');
  if (!file || file.toLowerCase().endsWith('.note')) return;
  const page = await maybe<number>(PluginCommAPI.getCurrentPageNum(), 'current page');
  await maybe(PluginFileAPI.openFile(file, typeof page === 'number' ? page : -1), 'reopen file');
}

/** The file and page on screen now, telling notes from documents by the file. */
export async function whereNow(): Promise<Origin> {
  const file = got<string>(await PluginCommAPI.getCurrentFilePath(), 'current file');
  return whereAmI(file.toLowerCase().endsWith('.note') ? 'NOTE' : 'DOC');
}

export async function whereAmI(app: 'NOTE' | 'DOC'): Promise<Origin> {
  const file = got<string>(await PluginCommAPI.getCurrentFilePath(), 'current file');
  // A notebook that is still loading reports page -1.
  const page = Math.max(0, got<number>(await PluginCommAPI.getCurrentPageNum(), 'current page') ?? 0);
  return {app, file, page};
}

/** How many pages the file on screen has, or null if the tablet won't say. */
export async function pageCount(o: Origin): Promise<number | null> {
  const n =
    o.app === 'NOTE'
      ? await maybe<number>(PluginFileAPI.getNoteTotalPageNum(o.file), 'page count')
      : await maybe<number>(PluginDocAPI.getCurrentTotalPages(), 'page count');
  return typeof n === 'number' && n > 0 ? n : null;
}

/** A page of the file on screen as a picture; for documents, its text too. */
export async function pageAttachment(o: Origin): Promise<Attachment> {
  const name = `page-${stamp()}.png`;
  const png = (await picturesDir()) + name;
  const label = `Page ${o.page + 1}`;
  if (o.app === 'NOTE') {
    // Fresh ink lives in memory until the note is saved; without this the
    // picture can miss what was just written.
    await maybe(PluginNoteAPI.saveCurrentNote(), 'save note');
    await madeThere(name, png, async tmp =>
      got(await PluginFileAPI.generateNotePng({notePath: o.file, page: o.page, times: 1, pngPath: tmp, type: 1}), 'page picture'),
    );
    return {kind: 'page', label, picture: png, file: o.file, page: o.page};
  }
  const scr = await Agent.screen();
  const size = {width: Math.min(5120, Math.round(scr.width)), height: Math.min(5120, Math.round(scr.height))};
  const pic = await madeThere(name, png, async tmp => got(await PluginDocAPI.generateCurrentDocImage(o.page, tmp, size, 0), 'document picture')).catch(
    () => null,
  );
  const text = (await maybe<string>(PluginDocAPI.getCurrentDocText(o.page), 'document text')) || '';
  return {kind: 'page', label, picture: pic ? png : undefined, text: text.trim() || undefined, file: o.file, page: o.page};
}

/** The lassoed part of a note: a picture of it, any typed text boxes in it, and where it is. */
export async function lassoAttachment(): Promise<Attachment> {
  const name = `lasso-${stamp()}.png`;
  const png = (await picturesDir()) + name;
  await madeThere(name, png, async tmp => {
    const made = got<{imagePath: string}>(await PluginCommAPI.generateLassoPreview(tmp), 'lasso picture');
    if (made?.imagePath && made.imagePath !== tmp) await Agent.copyFile(made.imagePath, tmp);
  });
  const rect = await maybe<Attachment['rect']>(PluginCommAPI.getLassoRect(), 'lasso position');
  // Text boxes and links are notebook calls; on a PDF they may fail or never answer, so they get a few seconds.
  const boxes = (await maybe<Array<{textContentFull?: string | null}>>(soon(PluginNoteAPI.getLassoText()), 'lasso text')) || [];
  const typed = boxes.map(b => (b.textContentFull || '').trim()).filter(Boolean).join('\n');
  const links = ((await maybe<LassoLink[]>(soon(PluginNoteAPI.getLassoLinks()), 'lasso links')) || []).map(linkLine).filter(Boolean);
  return {kind: 'lasso', label: 'Lassoed', picture: png, text: typed || undefined, rect: rect || undefined, links: links.length ? links : undefined};
}

type LassoLink = {category?: number; linkType?: number; destPath?: string; destPage?: number; showText?: string; fullText?: string};

/** A lassoed link in words: where it leads, so the AI can follow it. */
function linkLine(l: LassoLink): string {
  const to = (l.destPath || '').replace('/storage/emulated/0/', '');
  const page = typeof l.destPage === 'number' && l.destPage >= 0 ? `page ${l.destPage + 1} of ` : '';
  const what =
    l.linkType === 4 ? `the web address ${to}`
    : l.linkType === 0 ? `${page}the notebook ${to}`
    : l.linkType === 1 ? `the notebook ${to}`
    : l.linkType === 2 ? `${page}the document ${to}`
    : l.linkType === 3 ? `the picture ${to}`
    : l.linkType === 6 ? `a digest in ${to}`
    : to;
  if (!what) return '';
  const words = (l.fullText || l.showText || '').trim();
  return words ? `“${words}” links to ${what}` : `A link (drawn) to ${what}`;
}

/** Text selected in a PDF or book. */
export async function selectionAttachment(): Promise<Attachment | null> {
  const text = ((await maybe<string>(PluginDocAPI.getLastSelectedText(), 'selected text')) || '').trim();
  if (!text) return null;
  const short = text.length > 28 ? text.slice(0, 26).trimEnd() + '…' : text;
  return {kind: 'selection', label: `“${short}”`, text};
}
