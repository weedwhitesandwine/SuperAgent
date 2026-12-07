// Gathering what the AI gets to see: the page (as a picture, plus its text in a
// document), a lassoed piece of a note, or text selected in a document.
import {PluginCommAPI, PluginDocAPI, PluginFileAPI, PluginNoteAPI} from 'sn-plugin-lib';
import {Agent} from './native';
import {Attachment, picturesDir, stamp} from './store';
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

/** The file and page on screen now, telling notes from documents by the file. */
export async function whereNow(): Promise<Origin> {
  const file = got<string>(await PluginCommAPI.getCurrentFilePath(), 'current file');
  const page = got<number>(await PluginCommAPI.getCurrentPageNum(), 'current page');
  return {app: file.toLowerCase().endsWith('.note') ? 'NOTE' : 'DOC', file, page};
}

export async function whereAmI(app: 'NOTE' | 'DOC'): Promise<Origin> {
  const file = got<string>(await PluginCommAPI.getCurrentFilePath(), 'current file');
  const page = got<number>(await PluginCommAPI.getCurrentPageNum(), 'current page');
  return {app, file, page};
}

/** The page on screen as a picture; for documents, its text too. */
export async function pageAttachment(o: Origin): Promise<Attachment> {
  const png = (await picturesDir()) + `page-${stamp()}.png`;
  const label = `Page ${o.page + 1}`;
  if (o.app === 'NOTE') {
    // Fresh ink lives in memory until the note is saved; without this the
    // picture can miss what was just written.
    await maybe(PluginNoteAPI.saveCurrentNote(), 'save note');
    got(await PluginFileAPI.generateNotePng({notePath: o.file, page: o.page, times: 1, pngPath: png, type: 1}), 'page picture');
    return {kind: 'page', label, picture: png, file: o.file, page: o.page};
  }
  const scr = await Agent.screen();
  const size = {width: Math.min(5120, Math.round(scr.width)), height: Math.min(5120, Math.round(scr.height))};
  const pic = await maybe<boolean>(PluginDocAPI.generateCurrentDocImage(o.page, png, size, 0), 'document picture');
  const text = (await maybe<string>(PluginDocAPI.getCurrentDocText(o.page), 'document text')) || '';
  return {kind: 'page', label, picture: pic ? png : undefined, text: text.trim() || undefined, file: o.file, page: o.page};
}

/** The lassoed part of a note: a picture of it, any typed text boxes in it, and where it is. */
export async function lassoAttachment(): Promise<Attachment> {
  const png = (await picturesDir()) + `lasso-${stamp()}.png`;
  const preview = got<{imagePath: string}>(await PluginCommAPI.generateLassoPreview(png), 'lasso picture');
  const rect = await maybe<Attachment['rect']>(PluginCommAPI.getLassoRect(), 'lasso position');
  const boxes = (await maybe<Array<{textContentFull?: string | null}>>(PluginNoteAPI.getLassoText(), 'lasso text')) || [];
  const typed = boxes.map(b => (b.textContentFull || '').trim()).filter(Boolean).join('\n');
  return {kind: 'lasso', label: 'Lassoed', picture: preview?.imagePath || png, text: typed || undefined, rect: rect || undefined};
}

/** Text selected in a PDF or book. */
export async function selectionAttachment(): Promise<Attachment | null> {
  const text = ((await maybe<string>(PluginDocAPI.getLastSelectedText(), 'selected text')) || '').trim();
  if (!text) return null;
  const short = text.length > 28 ? text.slice(0, 26).trimEnd() + '…' : text;
  return {kind: 'selection', label: `“${short}”`, text};
}
