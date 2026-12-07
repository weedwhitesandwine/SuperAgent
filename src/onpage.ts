// Writing an answer onto the note as a typed text box.
import {PluginCommAPI, PluginFileAPI, PluginNoteAPI} from 'sn-plugin-lib';
import {Attachment} from './store';

const FONT = 30;
const MARGIN = 110;

/** Rough height of `text` wrapped at `width` px in a box of FONT-size type. */
function boxHeight(text: string, width: number): number {
  const perLine = Math.max(10, Math.floor(width / (FONT * 0.52)));
  const lines = text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
  return Math.round(lines * FONT * 1.25 + 40);
}

/**
 * Put `text` on the page now open. Under the lassoed writing when there was a
 * lasso (so it lands next to what it answers), else near the top; the box can
 * be moved afterwards with the lasso like any text box.
 */
export async function putOnPage(text: string, near?: Attachment): Promise<string | null> {
  try {
    const file = (await PluginCommAPI.getCurrentFilePath()) as any;
    const pageR = (await PluginCommAPI.getCurrentPageNum()) as any;
    const path: string = file?.result ?? file;
    const page: number = pageR?.result ?? pageR;
    if (!path || !path.endsWith('.note')) return 'Open a note to put the answer on its page.';
    const sizeR = (await PluginFileAPI.getPageSize(path, page)) as any;
    const size = sizeR?.result ?? sizeR ?? {width: 1404, height: 1872};
    const width = size.width - 2 * MARGIN;
    let top = 170;
    if (near?.rect && near.rect.bottom + 40 < size.height - 300) top = Math.round(near.rect.bottom + 30);
    const height = Math.min(boxHeight(text, width), size.height - top - 60);
    const res: any = await PluginNoteAPI.insertText({
      textContentFull: text,
      textRect: {left: MARGIN, top, right: MARGIN + width, bottom: top + height},
      fontSize: FONT,
      textAlign: 0,
      textBold: 0,
      textItalics: 0,
      textFrameWidthType: 0,
      textFrameStyle: 0,
      textEditable: 0,
    });
    if (res && res.success === false) return res.error?.message ?? 'The note refused the text.';
    return null;
  } catch (e: any) {
    return e?.message ?? String(e);
  }
}
