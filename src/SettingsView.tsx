// Settings: AI services and their keys, which model answers and which makes
// things, how the panel sits, quick questions and a note about you.
import React, {useEffect, useState} from 'react';
import {ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {STANDARD_STARTERS} from './ai';
import {bookTextSize, flushBookText} from './library';
import {Agent} from './native';
import {CLAUDE_MODELS, Choice, firstChoice, modelName, service, ServiceId, SERVICES, usableModels} from './services';
import {update} from './session';
import {deleteAllChats, KEY_FILE, loadSettings, saveSettings, Settings} from './store';
import {Button, Chip, Choice as Pick, Sizes, ui} from './ui';

const SHOWN = 14; // models listed at once; a filter finds the rest

export function SettingsView({
  z,
  settings,
  onSettings,
  keys,
  onKeys,
}: {
  z: Sizes;
  settings: Settings;
  onSettings: (s: Settings) => void;
  keys: Record<string, string>;
  onKeys: (k: Record<string, string>) => void;
}) {
  const [open, setOpen] = useState<ServiceId | null>(null);
  const [typed, setTyped] = useState('');
  const [base, setBase] = useState(settings.customBase);
  const [about, setAbout] = useState(settings.aboutMe);
  const [sure, setSure] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newAsk, setNewAsk] = useState('');
  const [loading, setLoading] = useState<ServiceId | null>(null);
  // Messages show in the panel: the tablet's pop-up messages appear behind it.
  const [msg, setMsg] = useState('');
  const say = (t: string) => setMsg(t);
  const [bookBytes, setBookBytes] = useState<number | null>(null);
  useEffect(() => {
    bookTextSize().then(setBookBytes);
  }, []);
  const clearBooks = async () => {
    await flushBookText();
    setBookBytes(await bookTextSize());
    say('Saved book text cleared.');
  };
  const starters = settings.starters ?? STANDARD_STARTERS;

  const change = async (c: Partial<Settings>) => {
    const next = await saveSettings(c);
    onSettings(next);
    return next;
  };

  /** Read a service's models with its key and keep the list. */
  const loadModels = async (id: ServiceId, quiet = false): Promise<string[]> => {
    if (id === 'anthropic') return CLAUDE_MODELS.map(m => m.id);
    setLoading(id);
    try {
      const list = usableModels(id, await Agent.listModels(id, settings.customBase));
      await change({models: {...(await loadSettings()).models, [id]: list}});
      if (!list.length && !quiet) say('The service listed no models that can read pages. Type a model name instead.');
      return list;
    } catch (e: any) {
      const m = String(e?.message ?? e);
      const name = SERVICES.find(x => x.id === id)?.short ?? 'The service';
      if (!quiet)
        say(/^(401|403)\b/.test(m) ? `${name} did not accept the API key, so its models could not be read. Check the key above.` : `Could not read the models: ${m}`);
      return [];
    } finally {
      setLoading(null);
    }
  };

  /** After a key is added: if the current choices can't be used, switch them to this service. */
  const keyAdded = async (id: ServiceId, hint: string | null) => {
    const k = {...keys};
    if (hint) k[id] = hint;
    onKeys(k);
    setTyped('');
    const list = await loadModels(id, true);
    const c: Partial<Settings> = {};
    if (!k[settings.model.service] || !settings.model.model) c.model = {service: id, model: firstChoice(id, list, false)};
    if (!k[settings.maker.service] || !settings.maker.model) c.maker = {service: id, model: firstChoice(id, list, true)};
    if (Object.keys(c).length) await change(c);
    say('Key saved');
  };

  const store = async (id: ServiceId) => {
    try {
      await keyAdded(id, await Agent.saveKey(id, typed));
    } catch (e: any) {
      say(e?.message ?? 'Could not save the key');
    }
  };

  const fromFile = async (id: ServiceId) => {
    try {
      await keyAdded(id, await Agent.importKeyFile(id, KEY_FILE));
      say('Key saved; the file was removed');
    } catch (e: any) {
      say(e?.message ?? 'No key file found');
    }
  };

  const forget = async (id: ServiceId) => {
    await Agent.forgetKey(id);
    const k = {...keys};
    delete k[id];
    onKeys(k);
  };

  const addStarter = async () => {
    if (!newLabel.trim() || !newAsk.trim()) return;
    await change({starters: [...starters, {label: newLabel.trim(), ask: newAsk.trim()}]});
    setNewLabel('');
    setNewAsk('');
  };

  const dropStarter = (i: number) => change({starters: starters.filter((_, j) => j !== i)});

  const clearChats = async () => {
    if (!sure) {
      setSure(true);
      return;
    }
    await deleteAllChats();
    update({chat: null, notice: null});
    setSure(false);
    const r = await Agent.clearTraces(false).catch(() => null);
    say(`All chats deleted${r?.clipboard ? ', and the copied answer taken off the clipboard' : ''}. The tablet’s own log is kept; clear it below if you wish.`);
  };

  /** What clearing the tablet's traces managed, in a sentence. */
  const traces = (r: {memory: boolean; files: number; clipboard: boolean} | null) =>
    !r
      ? 'The tablet’s log could not be cleared.'
      : r.memory || r.files
        ? `The tablet’s log was cleared${r.clipboard ? ', and the copied answer taken off the clipboard' : ''}.`
        : 'The tablet would not let its log be cleared; it is cleared when the tablet restarts.';

  const [sureLog, setSureLog] = useState(false);
  const clearLog = async () => {
    if (!sureLog) {
      setSureLog(true);
      return;
    }
    setSureLog(false);
    say(traces(await Agent.clearTraces(true).catch(() => null)));
  };

  const h = (t: string) => <Text style={[s.head, {fontSize: z.body, marginTop: z.pad * 1.4, marginBottom: z.pad * 0.5}]}>{t}</Text>;
  const p = (t: string) => <Text style={{fontSize: z.small, color: '#000', marginBottom: z.pad * 0.5}}>{t}</Text>;

  const serviceRow = (sv: (typeof SERVICES)[number]) => {
    const hint = keys[sv.id];
    const isOpen = open === sv.id;
    return (
      <View key={sv.id} style={[s.service, {paddingVertical: z.pad * 0.5}]}>
        <View style={s.rowTight}>
          <View style={{flex: 1}}>
            <Text style={{fontSize: z.body, fontWeight: 'bold', color: '#000'}}>{sv.name}</Text>
            <Text style={{fontSize: z.small, color: '#000'}}>{hint ? `Key ending ${hint} saved` : 'No key'}</Text>
          </View>
          <Chip
            label={isOpen ? 'Close' : hint ? 'Change' : 'Add key'}
            z={z}
            onPress={() => {
              setTyped('');
              setOpen(isOpen ? null : sv.id);
            }}
          />
        </View>
        {isOpen ? (
          <View style={{marginTop: z.pad * 0.6}}>
            {p(sv.help)}
            {sv.id === 'custom' ? (
              <TextInput
                value={base}
                onChangeText={setBase}
                onEndEditing={() => change({customBase: base.trim()})}
                placeholder="https://…/v1"
                placeholderTextColor="#555"
                autoCapitalize="none"
                autoCorrect={false}
                style={[s.input, s.flat, {fontSize: z.body, padding: z.pad * 0.5, marginBottom: 12}]}
              />
            ) : null}
            {hint ? (
              <Button label="Remove key" onPress={() => forget(sv.id)} z={z} style={s.left} />
            ) : (
              <View>
                <View style={s.row}>
                  <TextInput
                    value={typed}
                    onChangeText={setTyped}
                    placeholder={sv.placeholder}
                    placeholderTextColor="#555"
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry
                    style={[s.input, {fontSize: z.body, padding: z.pad * 0.6}]}
                  />
                  <Button label="Save" onPress={() => store(sv.id)} z={z} solid disabled={typed.trim().length < 20} style={{marginLeft: 12}} />
                </View>
                {p('No way to paste? Put the key alone in a text file at MyStyle/Plugins/SuperAgent/key.txt (by cable or a sync folder), then:')}
                <Button label="Read key from file" onPress={() => fromFile(sv.id)} z={z} style={s.left} />
              </View>
            )}
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <View style={{flex: 1}}>
    <ScrollView style={{flex: 1}} contentContainerStyle={{padding: z.pad, paddingBottom: z.pad * 3}} keyboardShouldPersistTaps="handled">
      <Text style={{fontSize: z.title, fontWeight: 'bold', color: '#000'}}>Settings</Text>

      {h('AI services')}
      {p('Add a key for each service you want to use. Keys are kept encrypted on this Supernote and each is only ever sent to its own service.')}
      {SERVICES.map(serviceRow)}

      {h('Answers come from')}
      <ModelPicker
        z={z}
        value={settings.model}
        keys={keys}
        settings={settings}
        loading={loading}
        loadModels={loadModels}
        forMaking={false}
        onPick={c => change({model: c})}
      />

      {h('Notebooks and templates are made by')}
      {p('When you ask for a notebook or a template, this model writes it, thinking it through. A strong model makes the best ones.')}
      <ModelPicker
        z={z}
        value={settings.maker}
        keys={keys}
        settings={settings}
        loading={loading}
        loadModels={loadModels}
        forMaking
        onPick={c => change({maker: c})}
      />

      {h('Answers')}
      <Pick z={z} value={settings.thorough ? 'deep' : 'quick'} onPick={v => change({thorough: v === 'deep'})} options={[{v: 'quick', label: 'Quick'}, {v: 'deep', label: 'Thorough'}]} />
      {p(
        settings.model.service !== 'anthropic'
          ? 'Quick and Thorough only change how long Claude thinks; other services answer the same either way.'
          : settings.thorough
          ? 'Claude thinks longer before answering. Slower and costs more.'
          : 'Answers come fast. Good for most questions.',
      )}

      {h('Panel')}
      <Pick z={z} value={settings.side} onPick={v => change({side: v})} options={[{v: 'right', label: 'Right side'}, {v: 'left', label: 'Left side'}]} />
      <Pick
        z={z}
        value={String(settings.share)}
        onPick={v => change({share: Number(v)})}
        options={[{v: '0.4', label: 'Narrow'}, {v: '0.5', label: 'Half'}, {v: '0.6', label: 'Wide'}]}
      />
      <Pick z={z} value={settings.large ? 'large' : 'normal'} onPick={v => change({large: v === 'large'})} options={[{v: 'normal', label: 'Normal text'}, {v: 'large', label: 'Large text'}]} />
      {p('Side and width apply the next time the panel opens.')}

      {h('Quick questions')}
      {p('Shown on a new chat. Tap one to ask it at once.')}
      {starters.map((x, i) => (
        <View key={i} style={[s.starter, {paddingVertical: z.pad * 0.4}]}>
          <View style={{flex: 1, marginRight: 10}}>
            <Text style={{fontSize: z.small, fontWeight: 'bold', color: '#000'}}>{x.label}</Text>
            <Text style={{fontSize: z.small, color: '#000'}} numberOfLines={2}>
              {x.ask}
            </Text>
          </View>
          <Chip label="Remove" z={z} onPress={() => dropStarter(i)} />
        </View>
      ))}
      <TextInput
        value={newLabel}
        onChangeText={setNewLabel}
        placeholder="Name, e.g. Translate"
        placeholderTextColor="#555"
        style={[s.input, s.flat, {fontSize: z.body, padding: z.pad * 0.5, marginTop: z.pad * 0.6}]}
      />
      <TextInput
        value={newAsk}
        onChangeText={setNewAsk}
        placeholder="The question, e.g. Translate this into French."
        placeholderTextColor="#555"
        multiline
        style={[s.input, s.flat, {fontSize: z.body, padding: z.pad * 0.5, marginTop: 10, minHeight: z.body * 3, textAlignVertical: 'top'}]}
      />
      <View style={[s.row, {marginTop: 10}]}>
        <Button label="Add" onPress={addStarter} z={z} disabled={!newLabel.trim() || !newAsk.trim()} />
        {settings.starters ? <Button label="Back to the standard ones" onPress={() => change({starters: null})} z={z} style={{marginLeft: 12}} /> : null}
      </View>

      {h('About you')}
      {p('Anything the AI should always know: your work, your level, how you like answers. Optional.')}
      <TextInput
        value={about}
        onChangeText={setAbout}
        onEndEditing={() => change({aboutMe: about})}
        multiline
        placeholder="e.g. I'm a nurse studying for exams; keep answers short."
        placeholderTextColor="#555"
        style={[s.input, {fontSize: z.body, padding: z.pad * 0.6, minHeight: z.body * 5, textAlignVertical: 'top'}]}
      />
      <Button label="Save" onPress={() => change({aboutMe: about})} z={z} disabled={about === settings.aboutMe} style={[s.left, {marginTop: 10}]} />

      {h(`Saved book text: ${bookBytes === null ? '…' : bookBytes < 1024 ? (bookBytes ? `${bookBytes} bytes` : 'none') : bookBytes < 1048576 ? `${Math.round(bookBytes / 1024)} KB` : `${(bookBytes / 1048576).toFixed(1)} MB`}`)}
      {p('To answer questions about a whole PDF or book, the AI reads its text once and keeps it while the book stays open. It is deleted when you open SuperAgent on a different file, or when the tablet restarts. It stays on this Supernote and never syncs.')}
      {p('Clearing it now is safe: nothing of yours is lost. The next question about a whole book just takes longer while its text is read again.')}
      <Button label="Clear now" onPress={clearBooks} z={z} disabled={!bookBytes} style={s.left} />

      {h('Chats')}
      <Button label={sure ? 'Tap again to delete every chat' : 'Delete all chats'} onPress={clearChats} z={z} style={s.left} />

      {h('Privacy')}
      {p('Questions, and the pages or text you attach, go from this Supernote straight to the service you chose, with your key. Nothing goes anywhere else. Chats are saved only on this Supernote.')}
      {p('The Supernote also keeps a running log of its own, which can record words you write with the handwriting keyboard and text that apps read from pages. This button clears that whole log, for every app, including what Supernote support may ask for when you report a problem.')}
      <Button label={sureLog ? 'Tap again to clear the whole tablet log' : 'Clear the tablet’s log'} onPress={clearLog} z={z} style={s.left} />
    </ScrollView>
      {msg ? (
        <View style={[s.msg, {padding: z.pad * 0.6}]}>
          <Text style={{flex: 1, fontSize: z.small, color: '#000'}}>{msg}</Text>
          <Chip label="✕" z={z} onPress={() => setMsg('')} />
        </View>
      ) : null}
    </View>
  );
}

/** Choose a service (one with a key), then one of its models. */
function ModelPicker({
  z,
  value,
  keys,
  settings,
  loading,
  loadModels,
  forMaking,
  onPick,
}: {
  z: Sizes;
  value: Choice;
  keys: Record<string, string>;
  settings: Settings;
  loading: ServiceId | null;
  loadModels: (id: ServiceId) => Promise<string[]>;
  forMaking: boolean;
  onPick: (c: Choice) => void;
}) {
  const [find, setFind] = useState('');
  const [own, setOwn] = useState('');
  const usable = SERVICES.filter(sv => keys[sv.id]);
  const small = {fontSize: z.small, color: '#000', marginBottom: z.pad * 0.5};
  if (!usable.length) return <Text style={small}>Add a key for a service above first.</Text>;

  const pickService = async (id: ServiceId) => {
    if (id === value.service) return;
    setFind('');
    const list = id === 'anthropic' ? [] : settings.models[id] ?? (await loadModels(id));
    onPick({service: id, model: firstChoice(id, list, forMaking)});
  };

  const svc = value.service;
  const models = svc === 'anthropic' ? CLAUDE_MODELS.map(m => m.id) : settings.models[svc] ?? [];
  const matching = find.trim() ? models.filter(m => m.toLowerCase().includes(find.trim().toLowerCase())) : models;
  const shown = matching.slice(0, SHOWN);

  return (
    <View>
      <View style={ui.wrap}>
        {usable.map(sv => (
          <Chip key={sv.id} label={service(sv.id).short} z={z} on={sv.id === svc} onPress={() => pickService(sv.id)} />
        ))}
      </View>
      {!keys[svc] ? <Text style={small}>{`No key for ${service(svc).name}: add one above, or pick a service here.`}</Text> : null}
      {keys[svc] ? (
        <View style={{marginTop: 4}}>
          {svc !== 'anthropic' && models.length > SHOWN ? (
            <TextInput
              value={find}
              onChangeText={setFind}
              placeholder={`Find among ${models.length} models`}
              placeholderTextColor="#555"
              autoCapitalize="none"
              autoCorrect={false}
              style={[s.input, s.flat, {fontSize: z.small, padding: z.pad * 0.4, marginBottom: 10}]}
            />
          ) : null}
          <View style={ui.wrap}>
            {shown.map(m => (
              <Chip key={m} label={modelName({service: svc, model: m})} z={z} on={m === value.model} onPress={() => onPick({service: svc, model: m})} />
            ))}
          </View>
          {matching.length > SHOWN ? <Text style={small}>{`…and ${matching.length - SHOWN} more: type to narrow the list.`}</Text> : null}
          {svc === 'anthropic' ? (
            <Text style={small}>{CLAUDE_MODELS.find(m => m.id === value.model)?.blurb ?? ''}</Text>
          ) : (
            <View>
              <Text style={small}>
                {loading === svc
                  ? 'Reading the models…'
                  : value.model
                  ? `Using ${value.model}. It must be able to read pictures, as pages are sent as pictures.`
                  : 'Choose a model.'}
              </Text>
              <View style={s.row}>
                <TextInput
                  value={own}
                  onChangeText={setOwn}
                  placeholder="Or type a model name"
                  placeholderTextColor="#555"
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[s.input, {fontSize: z.small, padding: z.pad * 0.4}]}
                />
                <Button
                  label="Use"
                  z={z}
                  disabled={!own.trim()}
                  style={{marginLeft: 10}}
                  onPress={() => {
                    onPick({service: svc, model: own.trim()});
                    setOwn('');
                  }}
                />
              </View>
              <Button label="Refresh the list" z={z} style={{alignSelf: 'flex-start'}} onPress={() => loadModels(svc)} />
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  msg: {flexDirection: 'row', alignItems: 'center', borderTopWidth: 2, borderTopColor: '#000', backgroundColor: '#fff'},
  head: {fontWeight: 'bold', color: '#000'},
  row: {flexDirection: 'row', alignItems: 'center', marginBottom: 14},
  rowTight: {flexDirection: 'row', alignItems: 'center'},
  service: {borderBottomWidth: 1, borderBottomColor: '#000'},
  input: {flex: 1, borderWidth: 2, borderColor: '#000', borderRadius: 12, color: '#000'},
  left: {alignSelf: 'flex-start'},
  flat: {flex: 0},
  starter: {flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: '#000'},
});
