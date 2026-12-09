// What the panel is showing, kept outside React: the buttons (which run with no
// panel on screen) put things here, and the panel picks them up when it mounts
// or, if it is already open, when it is told something changed.
import type {Running} from './ai';
import {Attachment, Chat} from './store';

export type Origin = {app: 'NOTE' | 'DOC'; file: string; page: number};

type State = {
  chat: Chat | null; // the conversation on screen
  waiting: Attachment[]; // shown with the next question, then part of that turn
  origin: Origin | null; // where the panel was last opened from
  prompt: string; // a question to put in the box (from the lasso / selection buttons)
  live: string | null; // the answer so far while one is arriving
  running: Running | null;
  making: string | null; // what is being made right now ("Writing page 2 of 3…")
  reading: string | null; // what the AI is looking up ("Reading Work note, page 2 of 5…")
  notice: {text: string; open?: string} | null; // a message above the question box, maybe with a file to open
};

const state: State = {chat: null, waiting: [], origin: null, prompt: '', live: null, running: null, making: null, reading: null, notice: null};
const watchers = new Set<() => void>();

export function current(): Readonly<State> {
  return state;
}

export function update(change: Partial<State>): void {
  Object.assign(state, change);
  watchers.forEach(w => w());
}

export function watch(w: () => void): () => void {
  watchers.add(w);
  return () => watchers.delete(w);
}

/** Carry on with the chat on screen if it's about the same file and recent. */
export function sameConversation(o: Origin): boolean {
  const c = state.chat;
  return !!c && c.file === o.file && Date.now() - c.updated < 20 * 60 * 1000;
}
