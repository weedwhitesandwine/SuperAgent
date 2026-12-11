/**
 * SuperAgent: an AI (Claude, ChatGPT, Gemini, Grok, Mistral or others) in a panel
 * beside the page.
 *
 * Three buttons, all without the plugin's full-screen view, so the page stays
 * usable: "SuperAgent" in the toolbar of notes and documents (shows the page),
 * "Ask AI" in the lasso menu of notes and documents (shows the lassoed part) and "Ask AI" in a
 * document's text-selection menu (shows the selected text).
 *
 * @format
 */
import {onPress} from './src/boot';
import {AppRegistry, Image, ToastAndroid} from 'react-native';
import {PluginCommAPI, PluginManager} from 'sn-plugin-lib';
import App from './App';
import {name as appName} from './app.json';
import {lassoAttachment, pageAttachment, selectionAttachment, whereAmI} from './src/context';
import {Agent} from './src/native';
import {flushBookText} from './src/library';
import {keepStarter} from './src/notebook';
import Sheet from './src/Sheet';
import {current, sameConversation, update} from './src/session';
import {loadSettings} from './src/store';

const TOOLBAR = 1;
const LASSO = 2;
const SELECTION = 3;

AppRegistry.registerComponent(appName, () => App);
AppRegistry.registerComponent('SuperAgentSheet', () => Sheet);

// PluginManager.init() runs in ./src/boot, imported first.

// Log the plugin's lifecycle states, but don't act on them. 4 (unmounted) and 5 (destroyed)
// come when the tablet tears the plugin down, and the tablet then removes the panel's window
// itself (SheetWindow notices and lets it go). Closing the panel here as well once closed it
// the moment it opened.
PluginManager.registerPluginLifeListener({
  onMsg(m) {
    console.log('[SuperAgent] plugin state', m?.state);
  },
});

// The plugin loads when the tablet starts: no book is open yet, so no saved book text is needed.
flushBookText();
// Ink on the page is switched off while the pen is over the panel; make sure it's on after a restart.
Agent.penInkOn().catch(() => undefined);

const icon = Image.resolveAssetSource(require('./assets/icon.png')).uri;
PluginManager.registerButton(1, ['NOTE', 'DOC'], {id: TOOLBAR, name: 'SuperAgent', icon, showType: 0});
PluginManager.registerButton(2, ['NOTE', 'DOC'], {id: LASSO, name: 'Ask AI', icon, showType: 0, editDataTypes: [0, 1, 2, 3, 4, 5]});
PluginManager.registerButton(3, ['DOC'], {id: SELECTION, name: 'Ask AI', icon, showType: 0});

const NEEDED = ['plugin.permission.FILE:READ', 'plugin.permission.FILE:WRITE', 'plugin.permission.FILE:DELETE', 'plugin.permission.INTERNET'];

async function allowed() {
  for (const p of NEEDED) {
    if ((await PluginManager.hasPermission(p)) === 1) continue;
    const r = await PluginManager.requestPermission(p);
    if (r !== 1 && r !== 2) return false;
  }
  return true;
}

// When a press began, while it is still being handled. A press that has hung
// (the tablet never answered) stops blocking the next one after a while.
let busySince = 0;

/** A message: in the panel when it is open (pop-ups appear behind it), else a pop-up. */
async function tell(text) {
  if (await Agent.sheetShown().catch(() => false)) update({notice: {text}});
  else ToastAndroid.show(text, ToastAndroid.LONG);
}

async function pressed(id) {
  if (busySince && Date.now() - busySince < 20000) return;
  busySince = Date.now();
  await Agent.holdAwake(true).catch(() => undefined);
  try {
    if (!(await allowed())) {
      ToastAndroid.show('SuperAgent needs file and internet access to work.', ToastAndroid.LONG);
      return;
    }
    // If the panel is open it may hold the input focus; hand it back so the
    // tablet reports the file in front now, not the one before.
    if (await Agent.sheetShown()) {
      await Agent.releaseFocus();
      await Agent.sleep(300);
    }
    const res = await PluginCommAPI.getCurrentFilePath();
    const path = (res && res.result) || '';
    const here = await whereAmI(path.toLowerCase().endsWith('.note') ? 'NOTE' : 'DOC');
    // Things attached by hand and not yet asked about (pages, lassos, selections,
    // perhaps from several files) keep the conversation going in any file.
    const pending = current().waiting.some(w => w.picked || w.kind === 'lasso' || w.kind === 'selection');
    if (!sameConversation(here) && !pending && !current().running) update({chat: null, notice: null});
    // Saved text of a book that is no longer open goes now (the plugin can't see a book close).
    if (!current().running) flushBookText(here.file);

    // In the same conversation, what is already attached stays: pages added
    // with "+ This page", earlier lassos and selections. A new one joins them.
    // (Only the page that came along by itself gives way to a lasso or selection.)
    const same = pending || sameConversation(here) || (current().chat === null && current().origin?.file === here.file);
    const kept = same ? current().waiting : [];
    let added;
    if (id === TOOLBAR) {
      const onScreen = kept.some(w => w.kind === 'page' && w.picked && w.file === here.file && w.page === here.page);
      added = onScreen ? [] : [await pageAttachment(here)];
    } else if (id === LASSO) added = [await lassoAttachment()];
    else if (id === SELECTION) {
      const sel = await selectionAttachment();
      if (!sel) {
        await tell('Select some text first.');
        return;
      }
      added = [sel];
    }
    const base = kept.filter(w => w.kind !== 'page' || w.picked);
    const waiting = [...base, ...added];
    // Several lassos: number their chips so they can be told apart.
    const lassos = waiting.filter(w => w.kind === 'lasso');
    if (lassos.length > 1) lassos.forEach((w, i) => (w.label = `Lassoed ${i + 1}`));
    update({origin: here, waiting});
    // Making notebooks while a PDF is open needs a blank starter notebook, which
    // can only be created from inside the Notes app: make it now if needed.
    if (here.app === 'NOTE') keepStarter();

    const s = await loadSettings();
    await Agent.showSheet({side: s.side, share: s.share, icon});
  } catch (e) {
    await tell(`SuperAgent: ${(e && e.message) || e}`);
  } finally {
    busySince = 0;
    Agent.holdAwake(false).catch(() => undefined);
  }
}

// Taps are caught in ./src/boot from the start; those that came while loading are handled now.
onPress(event => pressed(event.id));
