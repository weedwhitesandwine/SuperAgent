// One question and its answer (with anything the AI makes along the way), run
// outside React so it still finishes and is saved if the panel is closed.
import {chatRequest, pictureLimit, STANDARD_STARTERS, stream, titleFor} from './ai';
import {transcribePages} from './reading';
import {addSpent, Spent, speaker, spentOn} from './services';
import {pageAttachment, whereNow} from './context';
import {ELSEWHERE, LOOKUP_NAMES, MAX_LOOKUPS, runLookup} from './library';
import {runTool} from './maker';
import {Agent, awake} from './native';
import {notesKind, saveNotes} from './notebook';
import {current, update} from './session';
import {Attachment, Chat, loadSettings, Made, saveChat, stamp} from './store';

const MAX_ROUNDS = MAX_LOOKUPS + 6; // answer → look up / make → answer … at most this many requests per question

async function startChat(question: string, attached: Attachment[]): Promise<Chat> {
  const s = await loadSettings();
  const o = current().origin ?? {app: 'NOTE' as const, file: '', page: 0};
  return {
    id: stamp(),
    title: titleFor(question, attached, s.starters ?? STANDARD_STARTERS, o.file),
    app: o.app,
    file: o.file,
    page: o.page,
    created: Date.now(),
    updated: Date.now(),
    turns: [],
  };
}

/** Blocks go back to the API exactly as they came, minus our own markers. */
function clean(blocks: any[]): any[] {
  return blocks.map(b => {
    if (b && b._broken_input !== undefined) {
      const {_broken_input, ...rest} = b;
      return rest;
    }
    return b;
  });
}

/** Set by Stop: no further round starts, and nothing more is made. */
let cancelled = false;

function answer(chat: Chat): Promise<void> {
  cancelled = false;
  return awake(async () => {
    try {
      await rounds(chat);
    } catch (e: any) {
      // A tool call left without its result would make every later request fail.
      const last = chat.turns[chat.turns.length - 1];
      if (last?.role === 'assistant' && last.blocks.some(x => x?.type === 'tool_use')) last.blocks = [];
      chat.turns.push({role: 'assistant', blocks: [], text: '', model: '', at: Date.now(), note: `Something went wrong: ${e?.message ?? e}`});
    } finally {
      update({chat, running: null, live: null, making: null, reading: null});
      await saveChat(chat).catch(() => {});
    }
  });
}

/** Whether a notebook page is already attached to a question in this chat. */
const attachedIn = (chat: Chat) => (file: string, page: number) =>
  chat.turns.some(t => t.role === 'user' && t.attached.some(a => a.kind === 'page' && a.file === file && a.page === page));

async function rounds(chat: Chat): Promise<void> {
  const s = await loadSettings();
  const model = speaker(s.model);
  let lookups = 0;
  let read = false; // the overflow pages have been read into text for this question
  let readSpent: Spent | undefined;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    if (cancelled) break;
    if (pictureLimit(s.model)) {
      // Before every request: pages looked up in the last round may push older ones over the limit.
      readSpent = addSpent(readSpent, await transcribePages(chat, s.model, s.glossary ?? '', {stopped: () => cancelled}));
      read = true;
    }
    const last = round === MAX_ROUNDS - 1;
    const run = stream(chatRequest(chat, s, last || lookups >= MAX_LOOKUPS), sofar => update({live: sofar}), !read);
    update({running: run, live: '', making: null});
    const res = await run.done;
    const partial = current().live ?? '';
    if (!res.ok && res.pictureLimit && !read) {
      // The service just told us how many pictures it takes: read the rest into text, then ask again.
      read = true;
      readSpent = addSpent(readSpent, await transcribePages(chat, s.model, s.glossary ?? '', {stopped: () => cancelled}));
      round--;
      continue;
    }
    if (!res.ok) {
      chat.turns.push({role: 'assistant', blocks: [], text: res.stopped ? partial : '', model, at: Date.now(), note: res.message});
      break;
    }
    const calls = res.blocks.filter(b => b.type === 'tool_use');
    let note: string | undefined;
    if (res.stop === 'refusal') note = 'The AI declined to answer this.';
    else if (res.stop === 'max_tokens') note = 'The answer was cut short.';
    // Keep the original blocks (the API needs them back), but show only the text.
    chat.turns.push({role: 'assistant', blocks: res.stop === 'max_tokens' && calls.length ? [] : clean(res.blocks), text: res.text, model, at: Date.now(), note, spent: addSpent(spentOn(s.model, res.usage), readSpent)});
    readSpent = undefined; // counted once, on the first answer
    if (res.stop !== 'tool_use' || !calls.length) break;

    update({chat, live: null});
    const results: any[] = [];
    const made: Made[] = [];
    const looked: string[] = [];
    let spent: Spent | undefined; // what the making model used
    const stopped = () => cancelled;
    for (const call of calls) {
      if (cancelled) {
        results.push({type: 'tool_result', tool_use_id: call.id, content: 'Stopped by the user.', is_error: true});
        continue;
      }
      if (LOOKUP_NAMES.has(call.name)) {
        if (ELSEWHERE.has(call.name) && !s.lookElsewhere) {
          results.push({type: 'tool_result', tool_use_id: call.id, content: 'Looking in other notebooks and folders is switched off in Settings.', is_error: true});
          continue;
        }
        if (lookups >= MAX_LOOKUPS) {
          results.push({type: 'tool_result', tool_use_id: call.id, content: 'No more lookups for this question: answer with what you have found.', is_error: true});
          continue;
        }
        lookups++;
        update({reading: 'Looking…'});
        try {
          const r = await runLookup(call, stopped, m => update({reading: m}), attachedIn(chat));
          results.push({type: 'tool_result', tool_use_id: call.id, content: r.content, ...(r.isError ? {is_error: true} : {})});
          looked.push(r.looked);
        } catch {
          results.push({type: 'tool_result', tool_use_id: call.id, content: 'Stopped by the user.', is_error: true});
        } finally {
          update({reading: null});
        }
        continue;
      }
      const r = await runTool(call, chat, s, m => update({making: m}));
      results.push(r.result);
      if (r.made) made.push(r.made);
      spent = addSpent(spent, r.spent);
    }
    chat.turns.push({role: 'tool', results, made, looked, at: Date.now(), spent});
    await saveChat(chat);
    if (cancelled) break;
  }
}

const SHOWS = ['page', 'lasso', 'selection'];

/** What the AI was last shown of the page: in the chips waiting, else earlier in the chat. */
function lastShown(waiting: Attachment[], chat: Chat | null): Attachment | null {
  for (let i = waiting.length - 1; i >= 0; i--) if (SHOWS.includes(waiting[i].kind)) return waiting[i];
  const turns = chat?.turns ?? [];
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (t.role !== 'user') continue;
    for (let j = t.attached.length - 1; j >= 0; j--) if (SHOWS.includes(t.attached[j].kind)) return t.attached[j];
  }
  return null;
}

/**
 * The panel stays open while pages are turned and files are switched. Unless a
 * lasso or a selection is what's being asked about, every question goes with
 * the page on screen: added if nothing has been shown yet (a new chat), and
 * swapped in if a different page was shown last. Pages picked with "+ This page"
 * are sent as they are.
 */
async function followPage(waiting: Attachment[], chat: Chat | null): Promise<Attachment[]> {
  // Pages picked by hand with "+ This page" go exactly as picked.
  if (waiting.some(w => w.kind === 'page' && w.picked)) return waiting;
  const shown = lastShown(waiting, chat);
  if (shown && shown.kind !== 'page') return waiting;
  try {
    const here = await whereNow();
    if (shown && shown.file === here.file && shown.page === here.page) return waiting;
    const fresh = await pageAttachment(here);
    update({origin: here});
    return [...waiting.filter(w => w.kind !== 'page'), fresh];
  } catch {
    return waiting; // can't tell where we are: keep what was there
  }
}

let sending = false;

/**
 * Put the keyboard away and hand the input focus back to the page. While the
 * panel holds the focus the tablet reports the last notebook as the file in
 * front, even when a PDF is open.
 */
export async function giveBackFocus(): Promise<void> {
  try {
    await Agent.releaseFocus();
    await Agent.sleep(300);
  } catch {
    // the panel is closing: nothing to give back
  }
}

export async function send(question: string, extra: Attachment[] = []): Promise<void> {
  const st = current();
  if (st.running || sending) return;
  sending = true; // until the answer is done, so a second tap can't ask twice
  try {
    await giveBackFocus();
    const attached = [...(await followPage(st.waiting, st.chat)), ...extra];
    const chat = st.chat ?? (await startChat(question, attached));
    chat.turns.push({role: 'user', text: question, attached, at: Date.now()});
    update({chat, waiting: [], prompt: ''});
    await saveChat(chat);
    await answer(chat);
  } finally {
    sending = false;
  }
}

/** Ask again after an answer failed or was stopped. */
export async function retry(): Promise<void> {
  const st = current();
  const chat = st.chat;
  if (!chat || st.running) return;
  const last = chat.turns[chat.turns.length - 1];
  if (last?.role === 'assistant' && last.blocks.length === 0) chat.turns.pop();
  update({chat});
  await answer(chat);
}

/** What the whole chat has cost so far, or undefined if nothing was counted. */
export function chatSpent(chat: Chat | null): Spent | undefined {
  let total: Spent | undefined;
  for (const t of chat?.turns ?? []) if (t.role !== 'user') total = addSpent(total, t.spent);
  return total;
}

export function stopAnswer(): void {
  cancelled = true;
  current().running?.stop();
}

/** The tablet opens notebooks and text files; Markdown files only from a later firmware. */
export function canOpen(path: string): boolean {
  return !path.endsWith('.md');
}

/** An answer, as it is, into new notes (a notebook, Markdown, text or a PDF, as set in Settings). */
export async function saveAsNotebook(text: string): Promise<void> {
  const chat = current().chat;
  const heading = /^#{1,3}\s+(.+)$/m.exec(text)?.[1]?.replace(/[*_`]/g, '').trim();
  const title = (heading && heading.length <= 70 ? heading : chat?.title) || 'SuperAgent';
  update({making: 'Saving…'});
  try {
    const path = await awake(() => saveNotes(title, text, m => update({making: m})));
    update({making: null, notice: {text: `Saved “${title}” in INBOX as a ${notesKind(path)}.`, open: canOpen(path) ? path : undefined}});
  } catch (e: any) {
    update({making: null, notice: {text: `Could not save it: ${e?.message ?? e}`}});
  }
}
