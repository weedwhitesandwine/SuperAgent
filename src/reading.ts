// Reading page pictures into text, a batch per request, for services that take
// only a few pictures per request (Mistral: 8). The text then goes in their place.
import {pictureLimit, splitTranscript, stream, transcribeRequest} from './ai';
import {addSpent, Choice, Spent, spentOn} from './services';
import {update} from './session';
import {Chat, saveChat} from './store';

/** A picture in the chat, oldest first, and how to put its text in its place. */
type Slot = {label: string; picture: string; done: boolean; put: (text: string) => void};

/** Every picture the chat sends, in order: attached to questions, and pages the AI looked up. */
function pictureSlots(chat: Chat): Slot[] {
  const out: Slot[] = [];
  for (const t of chat.turns) {
    if (t.role === 'user') {
      for (const a of t.attached) {
        if (!a.picture || a.kind === 'writing') continue;
        out.push({
          label: a.label,
          picture: a.picture,
          done: !!a.transcribed,
          put: text => {
            a.text = a.text ? `${a.text}\n\n${text}` : text;
            a.transcribed = true;
          },
        });
      }
    } else if (t.role === 'tool') {
      for (const r of t.results) {
        if (!Array.isArray(r?.content)) continue;
        const parts: any[] = r.content;
        parts.forEach((part, i) => {
          if (part?.type !== 'image' || typeof part.source?.data !== 'string' || !part.source.data.startsWith('file:')) return;
          const before = parts[i - 1];
          out.push({
            label: before?.type === 'text' ? String(before.text).replace(/:$/, '') : 'Looked-up page',
            picture: part.source.data.slice(5),
            done: false,
            put: text => {
              parts[i] = {type: 'text', text: `(Its picture, read as text:)\n${text}`};
            },
          });
        });
      }
    }
  }
  return out;
}

/** How many page transcriptions run at once. */
const PARALLEL_READS = 3;

/**
 * When the service takes fewer pictures than the chat holds, the oldest ones
 * would be left out. Read those into text first, a service-sized batch per
 * request (several at once), so every page still reaches the AI. Only the
 * pictures that would be dropped are read, the newest go as pictures; with
 * `all`, every picture is read (for the writer, which then gets text only).
 */
export async function transcribePages(chat: Chat, c: Choice, glossary: string, o: {all?: boolean; stopped: () => boolean}): Promise<Spent | undefined> {
  const limit = pictureLimit(c);
  if (!limit || c.service === 'anthropic') return undefined;
  const slots = pictureSlots(chat);
  const dropped = o.all ? slots.length : slots.length - limit;
  if (dropped <= 0) return undefined;
  const todo = slots.slice(0, dropped).filter(x => !x.done);
  if (!todo.length) return undefined;
  const batches: Slot[][] = [];
  for (let i = 0; i < todo.length; i += limit) batches.push(todo.slice(i, i + limit));
  const t0 = Date.now();
  let done = 0;
  let spent: Spent | undefined;
  const show = () => update({making: `Reading pages into text (${done} of ${todo.length})…`});
  show();
  let next = 0;
  const worker = async () => {
    while (next < batches.length && !o.stopped()) {
      const batch = batches[next++];
      const res = await stream(transcribeRequest(c, batch.map(x => ({label: x.label, picture: x.picture})), glossary)).done;
      if (!res.ok) {
        console.log(`[SuperAgent] reading pages failed: ${res.message}`);
        continue; // those pictures are left out as before, with a note
      }
      spent = addSpent(spent, spentOn(c, res.usage));
      const texts = splitTranscript(res.text, batch.length);
      batch.forEach((x, i) => texts[i] && x.put(texts[i]));
      done += batch.length;
      show();
    }
  };
  await Promise.all(Array.from({length: Math.min(PARALLEL_READS, batches.length)}, worker));
  console.log(`[SuperAgent] read ${done} pages into text in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  update({making: null});
  await saveChat(chat).catch(() => {});
  return spent;
}

