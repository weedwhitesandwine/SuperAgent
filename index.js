/**
 * SuperAgent: an AI (Claude, Mistral, OpenAI, Gemini and others) in a panel
 * beside the page.
 *
 * Three buttons, all without the plugin's full-screen view, so the page stays
 * usable: "SuperAgent" in the toolbar of notes and documents (shows the page),
 * "Ask AI" in a note's lasso menu (shows the lassoed part) and "Ask AI" in a
 * document's text-selection menu (shows the selected text).
 *
 * @format
 */
import {AppRegistry, Image, ToastAndroid} from 'react-native';
import {PluginCommAPI, PluginManager} from 'sn-plugin-lib';
import App from './App';
import {name as appName} from './app.json';
import {lassoAttachment, pageAttachment, selectionAttachment, whereAmI} from './src/context';
import {Agent} from './src/native';
import {keepStarter} from './src/notebook';
import Sheet from './src/Sheet';
import {current, sameConversation, update} from './src/session';
import {loadSettings} from './src/store';

const TOOLBAR = 1;
const LASSO = 2;
const SELECTION = 3;

AppRegistry.registerComponent(appName, () => App);
AppRegistry.registerComponent('SuperAgentSheet', () => Sheet);

PluginManager.init();

const icon = Image.resolveAssetSource(require('./assets/icon.png')).uri;
PluginManager.registerButton(1, ['NOTE', 'DOC'], {id: TOOLBAR, name: 'SuperAgent', icon, showType: 0});
PluginManager.registerButton(2, ['NOTE'], {id: LASSO, name: 'Ask AI', icon, showType: 0, editDataTypes: [0, 1, 2, 3, 4, 5]});
PluginManager.registerButton(3, ['DOC'], {id: SELECTION, name: 'Ask AI', icon, showType: 0});

const NEEDED = ['plugin.permission.FILE:READ', 'plugin.permission.FILE:WRITE', 'plugin.permission.INTERNET'];

async function allowed() {
  for (const p of NEEDED) {
    if ((await PluginManager.hasPermission(p)) === 1) continue;
    const r = await PluginManager.requestPermission(p);
    if (r !== 1 && r !== 2) return false;
  }
  return true;
}

let busy = false;

async function pressed(id) {
  if (busy) return;
  busy = true;
  try {
    if (!(await allowed())) {
      ToastAndroid.show('SuperAgent needs file and internet access to work.', ToastAndroid.LONG);
      return;
    }
    // If the panel is open it may hold the input focus; hand it back so the
    // tablet reports the file in front now, not the one before.
    if (await Agent.sheetShown()) {
      await Agent.releaseFocus();
      await new Promise(r => setTimeout(r, 300));
    }
    const res = await PluginCommAPI.getCurrentFilePath();
    const path = (res && res.result) || '';
    const here = await whereAmI(path.toLowerCase().endsWith('.note') ? 'NOTE' : 'DOC');
    if (!sameConversation(here) && !current().running) update({chat: null});

    let waiting = [];
    if (id === TOOLBAR) waiting = [await pageAttachment(here)];
    else if (id === LASSO) waiting = [await lassoAttachment()];
    else if (id === SELECTION) {
      const sel = await selectionAttachment();
      if (!sel) {
        ToastAndroid.show('Select some text first.', ToastAndroid.SHORT);
        return;
      }
      waiting = [sel];
    }
    update({origin: here, waiting});
    // Making notebooks while a PDF is open needs a blank starter notebook, which
    // can only be created from inside the Notes app: make it now if needed.
    if (here.app === 'NOTE') keepStarter();

    const s = await loadSettings();
    await Agent.showSheet({side: s.side, share: s.share});
  } catch (e) {
    ToastAndroid.show(`SuperAgent: ${(e && e.message) || e}`, ToastAndroid.LONG);
  } finally {
    busy = false;
  }
}

PluginManager.registerButtonListener({
  onButtonPress(event) {
    pressed(event.id);
  },
});
