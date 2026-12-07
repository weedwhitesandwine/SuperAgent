// The panel beside the page.
import React, {useEffect, useReducer, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Chats} from './Chats';
import {modelName, service} from './services';
import {Agent} from './native';
import {current, update, watch} from './session';
import {SettingsView} from './SettingsView';
import {loadSettings, Settings} from './store';
import {Talk} from './Talk';
import {Button, Sizes, sizes} from './ui';

type View_ = 'talk' | 'chats' | 'settings';

export default function Sheet() {
  const [view, setView] = useState<View_>('talk');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [keys, setKeys] = useState<Record<string, string> | undefined>(undefined);
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  useEffect(() => watch(redraw), []);
  useEffect(() => {
    loadSettings().then(setSettings);
    Agent.keyHints().then(setKeys);
  }, []);

  if (!settings || keys === undefined) return <View style={s.page} />;
  const z = sizes(settings.large);
  const left = settings.side === 'left';

  const fresh = () => {
    current().running?.stop();
    update({chat: null, live: null, running: null, making: null, notice: null});
    setView('talk');
  };

  return (
    <View style={[s.page, left ? s.edgeRight : s.edgeLeft]}>
      <Header z={z} view={view} setView={setView} fresh={fresh} who={service(settings.model.service).short} model={modelName(settings.model)} />
      {view === 'talk' && <Talk z={z} hasKey={!!keys[settings.model.service] && !!settings.model.model} settings={settings} openSettings={() => setView('settings')} />}
      {view === 'chats' && <Chats z={z} back={() => setView('talk')} />}
      {view === 'settings' && <SettingsView z={z} settings={settings} onSettings={setSettings} keys={keys} onKeys={setKeys} />}
    </View>
  );
}

function Header({z, view, setView, fresh, who, model}: {z: Sizes; view: View_; setView: (v: View_) => void; fresh: () => void; who: string; model: string}) {
  const close = () => Agent.hideSheet();
  return (
    <View style={[s.header, {paddingHorizontal: z.pad, paddingVertical: z.pad * 0.6}]}>
      <View style={s.brand}>
        <Text style={{fontSize: z.title, fontWeight: 'bold', color: '#000'}}>{who}</Text>
        <Text style={{fontSize: z.small * 0.85, color: '#000', letterSpacing: 1}} numberOfLines={1}>
          {model ? model.toUpperCase() : 'NO MODEL CHOSEN'}
        </Text>
      </View>
      {view === 'talk' ? (
        <>
          <Button label="New" onPress={fresh} z={z} style={s.gap} />
          <Button label="Chats" onPress={() => setView('chats')} z={z} style={s.gap} />
          <Button label="Settings" onPress={() => setView('settings')} z={z} style={s.gap} />
        </>
      ) : (
        <Button label="‹ Back" onPress={() => setView('talk')} z={z} style={s.gap} />
      )}
      <Button label="✕" onPress={close} z={z} solid style={[s.gap, {minWidth: z.body * 2.3}]} />
    </View>
  );
}

const s = StyleSheet.create({
  page: {flex: 1, backgroundColor: '#fff'},
  edgeLeft: {borderLeftWidth: 4, borderLeftColor: '#000'},
  edgeRight: {borderRightWidth: 4, borderRightColor: '#000'},
  header: {flexDirection: 'row', alignItems: 'center', borderBottomWidth: 3, borderBottomColor: '#000'},
  brand: {flex: 1},
  gap: {marginLeft: 10},
});
