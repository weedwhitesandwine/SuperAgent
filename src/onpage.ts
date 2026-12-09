// Writing an answer onto the note as a typed text box.
import {PluginCommAPI, PluginFileAPI, PluginNoteAPI} from 'sn-plugin-lib';
import {Agent} from './native';
import {Attachment} from './store';

// Sizes for a Manta page (1920 px wide); other tablets scale them to their width.
const FONT = 44;
const MARGIN = 120;
const TOP = 170;
const GAP = 50;
const BOTTOM = 80;
// A text box's own inner margin, and the tablet's line pitch for its font.
const INNER = 90;
const PITCH = 1.18;

function unwrap<T>(res: any): T {
  if (res && typeof res === 'object' && 'success' in res) {
    if (!res.success) throw new Error(res.error?.message ?? 'failed');
    return res.result as T;
  }
  return res as T;
}

/**
 * How far down the page the writing goes (strokes, text boxes, headings,
 * pictures), in page pixels; 0 when nothing is written. Read from the page's
 * own elements: a page picture also shows the template (dots, lines), which
 * would make every page look full.
 */
async function writingEnds(path: string, page: number): Promise<number> {
  await PluginNoteAPI.saveCurrentNote().catch(() => undefined);
  const els: any[] = [];
  let bottom = 0;
  try {
    const got = unwrap<any[]>(await PluginFileAPI.getElements(page, path));
    if (Array.isArray(got)) els.push(...got);
    for (const e of els) {
      if (e?.type === 0 && e.stroke?.points) {
        const n = await e.stroke.points.size();
        const pts: Array<{y: number}> = n ? await e.stroke.points.getRange(0, n) : [];
        for (const pt of pts) if (pt && pt.y > bottom) bottom = pt.y;
      } else if (e?.textBox?.textRect) bottom = Math.max(bottom, e.textBox.textRect.bottom ?? 0);
      else if (e?.title) bottom = Math.max(bottom, (e.title.Y ?? 0) + (e.title.height ?? 0));
      else if (e?.picture?.rect) bottom = Math.max(bottom, e.picture.rect.bottom ?? 0);
    }
  } finally {
    for (const e of els) {
      try {
        e?.recycle ? e.recycle() : PluginCommAPI.recycleElement(e?.uuid);
      } catch {}
    }
  }
  return Math.round(bottom);
}

/** Height of a text box holding `text` at `font` size in a box `width` px wide. */
async function boxHeight(text: string, width: number, font: number): Promise<number> {
  let lines: number;
  try {
    [lines] = await Agent.measure([{text, size: font, bold: false, width: width - INNER}]);
  } catch {
    const perLine = Math.max(10, Math.floor((width - INNER) / (font * 0.5)));
    lines = text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
  }
  return Math.round(lines * font * PITCH + font);
}

/**
 * Put `text` on the page now open: under the lassoed writing when there was a
 * lasso (so it lands next to what it answers), otherwise below everything
 * already on the page, so it never covers writing. The box can be moved
 * afterwards with the lasso like any text box.
 */
export async function putOnPage(text: string, near?: Attachment): Promise<string | null> {
  try {
    const path = unwrap<string>(await PluginCommAPI.getCurrentFilePath());
    const page = unwrap<number>(await PluginCommAPI.getCurrentPageNum());
    if (!path || !path.toLowerCase().endsWith('.note')) return 'Open a note to put the answer on its page.';
    const size = unwrap<{width: number; height: number}>(await PluginFileAPI.getPageSize(path, page)) ?? {width: 1920, height: 2560};
    const k = size.width / 1920;
    const font = Math.round(FONT * k);
    const margin = Math.round(MARGIN * k);
    const width = size.width - 2 * margin;
    const height = await boxHeight(text, width, font);
    const room = (top: number) => size.height - Math.round(BOTTOM * k) - top;

    let top: number;
    if (near?.rect && room(near.rect.bottom + GAP * k) >= Math.min(height, size.height / 4)) {
      top = Math.round(near.rect.bottom + GAP * k);
    } else {
      const ends = await writingEnds(path, page);
      top = ends > 0 ? Math.max(Math.round(TOP * k), Math.round(ends + GAP * k)) : Math.round(TOP * k);
      if (room(top) < Math.min(height, size.height / 4)) {
        return 'There isn’t room below the writing on this page. Turn to a blank page (or add one), then tap Put on page again.';
      }
    }
    const res: any = await PluginNoteAPI.insertText({
      textContentFull: text,
      textRect: {left: margin, top, right: margin + width, bottom: top + Math.min(height, room(top))},
      fontSize: font,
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
