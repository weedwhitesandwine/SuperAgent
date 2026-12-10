/**
 * Imported first by index.js, so the plugin tells the tablet which plugin
 * library it uses before anything else loads. Until it does, the tablet takes
 * the plugin for an old, unsupported one, and a tap on its button in that
 * moment shows "This plugin is not compatible with the current system version".
 *
 * Starting early also means the tablet can hand over the tap that woke the
 * plugin before the rest of it has loaded, so taps are caught here and kept
 * until index.js is ready for them (onPress).
 */
import {PluginManager} from 'sn-plugin-lib';

PluginManager.init();

let handler = null;
const waiting = [];

PluginManager.registerButtonListener({
  onButtonPress(event) {
    if (handler) handler(event);
    else waiting.push(event);
  },
});

/** Hand every tap to `h`, starting with any that came in while the plugin was loading. */
export function onPress(h) {
  handler = h;
  while (waiting.length) h(waiting.shift());
}
