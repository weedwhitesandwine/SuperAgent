// The Java side of the plugin, typed. See android/.../AgentModule.java.
import {DeviceEventEmitter, EmitterSubscription, NativeModules} from 'react-native';

type Screen = {width: number; height: number; density: number};

interface AgentNative {
  screen(): Promise<Screen>;
  showSheet(opts: {side: 'left' | 'right'; share: number; icon?: string}): Promise<boolean>;
  /** Close SuperAgent: the panel and the bubble. */
  hideSheet(): Promise<boolean>;
  /** Fold the panel into the bubble. */
  foldSheet(): Promise<boolean>;
  /** Forget where the panel was moved to, so it opens at its place from Settings. */
  forgetSheetPlace(): Promise<boolean>;
  sheetShown(): Promise<boolean>;
  releaseFocus(): Promise<boolean>;
  fitKeyboard(): void;
  dataDir(): Promise<string>;
  sleep(ms: number): Promise<boolean>;
  holdAwake(on: boolean): Promise<boolean>;
  saveKey(service: string, key: string): Promise<string | null>;
  importKeyFile(service: string, path: string): Promise<string | null>;
  keyHints(): Promise<Record<string, string>>;
  forgetKey(service: string): Promise<boolean>;
  ask(id: string, service: string, body: string): Promise<boolean>;
  listModels(service: string): Promise<string>;
  stop(id: string): void;
  readText(path: string): Promise<string | null>;
  writeText(path: string, text: string): Promise<boolean>;
  makeDir(path: string): Promise<boolean>;
  remove(path: string): Promise<boolean>;
  list(path: string): Promise<string[]>;
  copy(text: string): Promise<boolean>;
  /** The text on the clipboard now, or '' (for pasting a key). */
  clipboardText(): Promise<string>;
  /** Take an answer this plugin copied off the clipboard; true if one was there. */
  clearClipboard(): Promise<boolean>;
  exists(path: string): Promise<boolean>;
  /** Write notes (laid-out pieces, as JSON) as a PDF. */
  makePdf(path: string, piecesJson: string): Promise<boolean>;
  /** Open a .txt the plugin made in the tablet's text reader. */
  openText(path: string): Promise<boolean>;
  /** Switch the tablet's pen ink on the page back on. */
  penInkOn(): Promise<boolean>;
  listDir(path: string): Promise<Array<{name: string; dir: boolean; modified: number}>>;
  /** Bring a picture's long edge down to maxSide, in place. */
  shrink(path: string, maxSide: number): Promise<boolean>;
  /** Bytes in a file, or in a folder and everything in it. */
  size(path: string): Promise<number>;
  copyFile(from: string, to: string): Promise<boolean>;
  measure(items: Array<{text: string; size: number; bold: boolean; width: number}>): Promise<number[]>;
  drawTemplate(design: string, width: number, height: number, path: string): Promise<boolean>;
}

export const Agent: AgentNative = NativeModules.Agent;

export type TextEvent = {id: string; chunk: string};
export type DoneEvent = {id: string; content: string; stop: string | null; usage: string};
export type FailEvent = {id: string; status: number; message: string};

export function onText(f: (e: TextEvent) => void): EmitterSubscription {
  return DeviceEventEmitter.addListener('agent:text', f);
}
export function onDone(f: (e: DoneEvent) => void): EmitterSubscription {
  return DeviceEventEmitter.addListener('agent:done', f);
}
export function onFail(f: (e: FailEvent) => void): EmitterSubscription {
  return DeviceEventEmitter.addListener('agent:fail', f);
}

/**
 * Run a job that must finish even if the panel is closed meanwhile: the panel
 * lets the plugin sleep a few seconds after it closes, unless a job is running.
 */
export async function awake<T>(job: () => Promise<T>): Promise<T> {
  await Agent.holdAwake(true);
  try {
    return await job();
  } finally {
    await Agent.holdAwake(false);
  }
}
