// The Java side of the plugin, typed. See android/.../AgentModule.java.
import {DeviceEventEmitter, EmitterSubscription, NativeModules} from 'react-native';

type Screen = {width: number; height: number; density: number};

interface AgentNative {
  screen(): Promise<Screen>;
  showSheet(opts: {side: 'left' | 'right'; share: number}): Promise<boolean>;
  hideSheet(): Promise<boolean>;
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
  ask(id: string, service: string, customBase: string, body: string): Promise<boolean>;
  listModels(service: string, customBase: string): Promise<string>;
  stop(id: string): void;
  readText(path: string): Promise<string | null>;
  writeText(path: string, text: string): Promise<boolean>;
  makeDir(path: string): Promise<boolean>;
  remove(path: string): Promise<boolean>;
  list(path: string): Promise<string[]>;
  copy(text: string): Promise<boolean>;
  /** Clear the tablet's system log (in memory and its saved copies) and an answer left on the clipboard. */
  clearTraces(): Promise<{memory: boolean; files: number; clipboard: boolean}>;
  exists(path: string): Promise<boolean>;
  copyFile(from: string, to: string): Promise<boolean>;
  padClear(): Promise<boolean>;
  padSave(path: string): Promise<boolean>;
  /** The lowest inked row of a page picture, as a share of its height (0 = empty). */
  inkBottom(path: string): Promise<number>;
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
