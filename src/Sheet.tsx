// The panel beside the page.
import React, {useEffect, useReducer, useState} from 'react';
import {Keyboard, StyleSheet, View} from 'react-native';
import {wakePdfInk, whereNow} from './context';
import {Chats} from './Chats';
import {Choice, modelName, service} from './services';
import {Agent} from './native';
import {current, update, watch} from './session';
import {SettingsView} from './SettingsView';
import {loadSettings, saveSettings, Settings, textSizeOf} from './store';
import {Talk} from './Talk';
import {Button, Lines, Sizes, sizes} from './ui';

type View_ = 'talk' | 'chats' | 'settings';

export default function Sheet() {
  const [view, setView] = useState<View_>('talk');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [keys, setKeys] = useState<Record<string, string> | undefined>(undefined);
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  useEffect(() => watch(redraw), []);
  // Opened from the bubble, perhaps in another file: note where we are now.
  useEffect(() => {
    whereNow()
      .then(o => update({origin: o}))
      .catch(() => undefined);
  }, []);
  // On a PDF the page takes no ink after the keyboard has been up; reopening it fixes that.
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidHide', () => {
      Agent.sleep(500)
        .then(wakePdfInk)
        .catch(() => undefined);
    });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    loadSettings().then(setSettings);
    Agent.keyHints().then(setKeys);
  }, []);

  if (!settings || keys === undefined) return <View style={s.page} />;
  const z = sizes(textSizeOf(settings));

  const fresh = () => {
    current().running?.stop();
    update({chat: null, live: null, running: null, making: null, notice: null});
    setView('talk');
  };

  // A reopened chat carries on with the model it was using (and the header says
  // so), as long as that service's key is still saved.
  const resume = async (c: Choice) => {
    if (!keys[c.service]) return;
    if (c.service === settings.model.service && c.model === settings.model.model) return;
    setSettings(await saveSettings({model: c}));
  };

  return (
    <View style={s.page}>
      <Header z={z} view={view} setView={setView} fresh={fresh} who={service(settings.model.service).short} model={modelName(settings.model)} />
      {view === 'talk' && <Talk z={z} hasKey={!!keys[settings.model.service] && !!settings.model.model} settings={settings} openSettings={() => setView('settings')} />}
      {view === 'chats' && <Chats z={z} back={() => setView('talk')} resume={resume} />}
      {view === 'settings' && <SettingsView z={z} settings={settings} onSettings={setSettings} keys={keys} onKeys={setKeys} />}
    </View>
  );
}

function Header({z, view, setView, fresh, who, model}: {z: Sizes; view: View_; setView: (v: View_) => void; fresh: () => void; who: string; model: string}) {
  const close = () => Agent.hideSheet();
  const fold = () => Agent.foldSheet();
  // In a narrow panel (or with large text) the buttons go on a row of their
  // own under the name, so none is squeezed out or cut off.
  const [width, setWidth] = useState(0);
  const compact = width > 0 && width < z.body * 36;
  const brand = (
    <View style={s.brand}>
      <Lines style={{fontSize: z.title, fontWeight: 'bold', color: '#000'}} numberOfLines={1}>
        {who}
      </Lines>
      <Lines style={{fontSize: z.small * 0.85, color: '#000', letterSpacing: 1}} numberOfLines={1}>
        {model ? model.toUpperCase() : 'NO MODEL CHOSEN'}
      </Lines>
    </View>
  );
  const buttons =
    view === 'talk' ? (
      <>
        <Button label="New" onPress={fresh} z={z} style={compact ? s.gapRight : s.gap} />
        <Button label="Chats" onPress={() => setView('chats')} z={z} style={compact ? s.gapRight : s.gap} />
        <Button label="Settings" onPress={() => setView('settings')} z={z} style={compact ? s.gapRight : s.gap} />
      </>
    ) : (
      <Button label="‹ Back" onPress={() => setView('talk')} z={z} style={compact ? s.gapRight : s.gap} />
    );
  const shut = (
    <>
      <Button label="–" onPress={fold} z={z} style={[s.gap, {minWidth: z.body * 2.3}]} />
      <Button label="✕" onPress={close} z={z} solid style={[s.gap, {minWidth: z.body * 2.3}]} />
    </>
  );
  return (
    <View style={[s.header, {paddingHorizontal: z.pad, paddingVertical: z.pad * 0.6}]} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      {compact ? (
        <>
          <View style={s.line}>
            {brand}
            {shut}
          </View>
          <View style={[s.line, {marginTop: z.pad * 0.5}]}>{buttons}</View>
        </>
      ) : (
        <View style={s.line}>
          {brand}
          {buttons}
          {shut}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  page: {flex: 1, backgroundColor: '#fff'},
  header: {borderBottomWidth: 3, borderBottomColor: '#000'},
  line: {flexDirection: 'row', alignItems: 'center'},
  brand: {flex: 1, minWidth: 0},
  gap: {marginLeft: 10},
  gapRight: {marginRight: 10},
});
