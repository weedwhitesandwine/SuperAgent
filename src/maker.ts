// Carrying out what the AI asks to make: a typed notebook or a page template.
// The chat model only writes a brief; the "making" model (Settings) does the work.
import {makerRequest, stream} from './ai';
import {addSpent, service, Spent, spentOn} from './services';
import {freePath, notesKind, pageSize, safeName, saveNotes, TEMPLATES, writeNotebook} from './notebook';
import {Agent} from './native';
import {Chat, Made, Settings} from './store';
import {update} from './session';

const NOTEBOOK_SYSTEM = [
  'You write the contents of a typed notebook for a Supernote, a black-and-white e-ink tablet.',
  'Write in Markdown only: headings (#, ##, ###), short paragraphs, bullet and numbered lists, "- [ ]" for things to tick off, and ">" for quotes. No tables wider than three columns, no images, no emoji, no code unless asked.',
  'Write the notebook itself and nothing else: no preamble, no remarks about the task. Do not repeat the title as the first heading.',
].join('\n\n');

const TEMPLATE_SYSTEM = [
  'You design page templates for a Supernote, a black-and-white e-ink tablet people write on with a pen. A template is the background of a page: the lines, boxes and labels someone writes on.',
  'Draw on a portrait page 1000 units wide and 1333 units tall; (0,0) is the top left. Keep everything between x 70 and 960 (the tablet toolbar covers the left edge) and y 40 and 1300.',
  'Shapes ("kind"):',
  '- text: a label at x,y (top left), wrapped to width w; size is the font size (18–60), bold and align apply.',
  '- line: from x,y to x+w,y+h.',
  '- box: rectangle x,y,w,h; spacing is the corner radius; fill none, light (pale grey) or dark (black).',
  '- ruled: horizontal writing lines across x..x+w, every spacing units down to y+h.',
  '- grid: square grid over x,y,w,h, every spacing units.',
  '- dots: dot grid over x,y,w,h, every spacing units; stroke is the dot radius.',
  '- circle: diameter w with its top left at x,y.',
  'stroke is the line thickness (1–3 for writing lines, up to 5 for borders). Lines to write on are 38–50 units apart. Unused fields: 0, "" or false.',
  'Make it clean and useful: generous writing space, clear labels, nothing decorative that gets in the way of writing. Light fills only for headers or small areas.',
].join('\n');

const NUM = {type: 'number'};
const TEMPLATE_SCHEMA = {
  schema: {
    type: 'object',
    properties: {
      name: {type: 'string'},
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            kind: {type: 'string', enum: ['text', 'line', 'box', 'ruled', 'grid', 'dots', 'circle']},
            x: NUM,
            y: NUM,
            w: NUM,
            h: NUM,
            text: {type: 'string'},
            size: NUM,
            bold: {type: 'boolean'},
            align: {type: 'string', enum: ['left', 'center', 'right']},
            stroke: NUM,
            spacing: NUM,
            fill: {type: 'string', enum: ['none', 'light', 'dark']},
          },
          required: ['kind', 'x', 'y', 'w', 'h', 'text', 'size', 'bold', 'align', 'stroke', 'spacing', 'fill'],
          additionalProperties: false,
        },
      },
    },
    required: ['name', 'items'],
    additionalProperties: false,
  },
};

/** What the making model has used for the tool call being carried out. */
let bill: Spent | undefined;

async function compose(chat: Chat, s: Settings, system: string, job: string, format?: {schema: object}): Promise<string> {
  const run = stream(makerRequest(s, system, chat, job, format));
  update({running: run}); // so Stop reaches it too
  const res = await run.done;
  if (res.ok) bill = addSpent(bill, spentOn(s.maker, res.usage));
  if (!res.ok) throw Object.assign(new Error(res.message), {stopped: !!res.stopped});
  if (res.stop === 'refusal') throw new Error(`${service(s.maker.service).short} declined to make this.`);
  if (!res.text.trim()) throw new Error('Nothing came back to make it from.');
  return res.text;
}

/** The JSON object in an answer, even if it came wrapped in a code fence or a sentence. */
function jsonIn(text: string): any {
  const t = text.trim();
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('The design did not come back as JSON.');
    return JSON.parse(t.slice(a, b + 1));
  }
}

const JSON_ONLY =
  'Answer with only a JSON object and nothing else: {"name": string, "items": [{"kind", "x", "y", "w", "h", "text", "size", "bold", "align", "stroke", "spacing", "fill"}, …]}.';

/** The template design. Not every service can hold an answer to a schema; those get asked for plain JSON instead. */
async function design(chat: Chat, s: Settings, job: string): Promise<any> {
  try {
    return jsonIn(await compose(chat, s, TEMPLATE_SYSTEM, job, TEMPLATE_SCHEMA));
  } catch (e: any) {
    if (s.maker.service === 'anthropic' || e?.stopped) throw e;
    return jsonIn(await compose(chat, s, TEMPLATE_SYSTEM, `${job}\n\n${JSON_ONLY}`));
  }
}

export async function makeNotebookFromBrief(chat: Chat, s: Settings, title: string, brief: string, progress: (m: string) => void): Promise<Made> {
  progress(`Writing “${title}”…`);
  const md = await compose(chat, s, NOTEBOOK_SYSTEM, `Write the notebook "${title}".\n\nBrief: ${brief}`);
  const path = await saveNotes(title, md, progress);
  return {kind: 'notebook', title, path};
}

export async function makeTemplateFromBrief(chat: Chat, s: Settings, title: string, brief: string, progress: (m: string) => void): Promise<Made> {
  progress(`Designing “${title}”…`);
  const d = await design(chat, s, `Design the template "${title}".\n\nBrief: ${brief}`);
  if (!Array.isArray(d?.items)) throw new Error('The design had nothing to draw.');
  progress('Drawing the template…');
  const size = await pageSize();
  await Agent.makeDir(TEMPLATES);
  const path = await freePath(TEMPLATES, d.name || title, 'png');
  await Agent.drawTemplate(JSON.stringify(d), size.width, size.height, path);
  return {kind: 'template', title: safeName(d.name || title), path};
}

/** A blank notebook on a template the AI made. */
export async function notebookOnTemplate(made: Made): Promise<string> {
  const size = await pageSize();
  return writeNotebook(made.title, [{texts: [], ink: []}], size, made.path);
}

/** Run one tool call from the AI; returns what goes back to it and what was made. */
export async function runTool(block: any, chat: Chat, s: Settings, progress: (m: string) => void): Promise<{result: any; made?: Made; spent?: Spent}> {
  bill = undefined;
  const reply = (content: string, isError = false) => ({type: 'tool_result', tool_use_id: block.id, content, ...(isError ? {is_error: true} : {})});
  const input = block.input ?? {};
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const brief = typeof input.brief === 'string' ? input.brief.trim() : '';
  if (block._broken_input !== undefined || !title || !brief) {
    return {result: reply('The request was incomplete (it needs a title and a brief). Try again.', true)};
  }
  try {
    if (block.name === 'make_notebook') {
      const made = await makeNotebookFromBrief(chat, s, title, brief, progress);
      return {result: reply(`Saved "${made.title}" in INBOX as a ${notesKind(made.path)}.`), made, spent: bill};
    }
    if (block.name === 'make_template') {
      const made = await makeTemplateFromBrief(chat, s, title, brief, progress);
      return {
        result: reply(`Saved the template "${made.title}". It is listed under New notebook → Templates → Customization.`),
        made,
        spent: bill,
      };
    }
    return {result: reply(`There is no tool called ${block.name}.`, true)};
  } catch (e: any) {
    const why = e?.message ?? String(e);
    const kind = block.name === 'make_template' ? 'template' : 'notebook';
    return {result: reply(`Making it failed: ${why}`, true), made: {kind, title, path: '', failed: why}, spent: bill};
  }
}
