// Settings: AI services and their keys, which model answers and which makes
// things, how the panel sits, quick questions and a note about you.
import React, {useEffect, useState} from 'react';
import {ScrollView, StyleSheet, TextInput, View} from 'react-native';
import {effortOf, STANDARD_STARTERS, Starter} from './ai';
import {bookTextSize, flushBookText} from './library';
import {Agent} from './native';
import {CLAUDE_MODELS, Choice, firstChoice, modelName, service, ServiceId, SERVICES, usableModels} from './services';
import {update} from './session';
import {deleteAllChats, KEY_FILE, loadSettings, saveSettings, Settings, textSizeOf} from './store';
import {Button, Chip, Choice as Pick, Lines, Sizes, ui} from './ui';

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
  const [about, setAbout] = useState(settings.aboutMe);
  const [words, setWords] = useState(settings.glossary);
  const [sure, setSure] = useState(false);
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
      const list = usableModels(id, await Agent.listModels(id));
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

  const paste = async () => {
    const t = (await Agent.clipboardText().catch(() => '')).trim();
    if (t) setTyped(t);
    else say('Nothing to paste: copy the key first.');
  };

  const forget = async (id: ServiceId) => {
    await Agent.forgetKey(id);
    const k = {...keys};
    delete k[id];
    onKeys(k);
  };

  const clearChats = async () => {
    if (!sure) {
      setSure(true);
      return;
    }
    await deleteAllChats();
    update({chat: null, notice: null});
    setSure(false);
    const clip = await Agent.clearClipboard().catch(() => false);
    say(`All chats deleted${clip ? ', and the copied answer taken off the clipboard' : ''}.`);
  };


  const h = (t: string) => <Lines style={[s.head, {fontSize: z.body, marginTop: z.pad * 1.4, marginBottom: z.pad * 0.5}]}>{t}</Lines>;
  const p = (t: string) => <Lines style={{fontSize: z.small, color: '#000', marginBottom: z.pad * 0.5}}>{t}</Lines>;

  const serviceRow = (sv: (typeof SERVICES)[number]) => {
    const hint = keys[sv.id];
    const isOpen = open === sv.id;
    return (
      <View key={sv.id} style={[s.service, {paddingVertical: z.pad * 0.5}]}>
        <View style={s.rowTight}>
          <View style={{flex: 1}}>
            <Lines style={{fontSize: z.body, fontWeight: 'bold', color: '#000'}}>{sv.name}</Lines>
            <Lines style={{fontSize: z.small, color: '#000'}}>{hint ? `Key ending ${hint} saved` : 'No key'}</Lines>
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
                  <Button label="Paste" onPress={paste} z={z} style={{marginLeft: 12}} />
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
      <Lines style={{fontSize: z.title, fontWeight: 'bold', color: '#000'}}>Settings</Lines>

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

      {h('Notes are saved as')}
      <Pick
        z={z}
        value={settings.notesAs ?? 'note'}
        onPick={v => change({notesAs: v})}
        options={[{v: 'note', label: 'Notebook'}, {v: 'md', label: 'Markdown'}, {v: 'txt', label: 'Text'}, {v: 'pdf', label: 'PDF'}]}
      />
      {p(
        (settings.notesAs ?? 'note') === 'md'
          ? 'Notes the AI makes, and answers you save, become Markdown files (.md) in INBOX: easy to use in Obsidian and other apps. This Supernote may not open them yet.'
          : settings.notesAs === 'txt'
          ? 'Notes the AI makes, and answers you save, become plain text files (.txt) in INBOX, which open on this Supernote and anywhere else.'
          : settings.notesAs === 'pdf'
          ? 'Notes the AI makes, and answers you save, become PDFs in INBOX, shaped like this screen: you can write on them here and open them anywhere.'
          : 'Notes the AI makes, and answers you save, become typed notebooks (.note) in INBOX that you can write on.',
      )}

      {h('Answers')}
      <Pick
        z={z}
        value={effortOf(settings)}
        onPick={v => change({effort: v, thorough: v === 'high'})}
        options={[{v: 'low', label: 'Quick'}, {v: 'medium', label: 'Balanced'}, {v: 'high', label: 'Thorough'}]}
      />
      {p(
        settings.model.service !== 'anthropic'
          ? `These only change how long Claude thinks; ${service(settings.model.service).short} answers the same either way.`
          : effortOf(settings) === 'high'
          ? 'Claude thinks longest before answering. Slower and costs more.'
          : effortOf(settings) === 'medium'
          ? 'Claude thinks a little before answering. A middle way.'
          : 'Answers come fast. Good for most questions.',
      )}

      {h('Other notebooks')}
      <Pick
        z={z}
        value={settings.lookElsewhere ? 'on' : 'off'}
        onPick={v => change({lookElsewhere: v === 'on'})}
        options={[{v: 'on', label: 'The AI may look'}, {v: 'off', label: 'Only what I show it'}]}
      />
      {p(
        settings.lookElsewhere
          ? 'When a question needs it, the AI can find and open your other notebooks (in Note, Document, INBOX and EXPORT) and read their pages.'
          : 'The AI sees only the pages you attach, and can search the PDF or book that is open. It cannot open your other notebooks.',
      )}

      {h('Panel')}
      <Pick z={z} value={settings.side} onPick={v => change({side: v}).then(() => Agent.forgetSheetPlace())} options={[{v: 'right', label: 'Right side'}, {v: 'left', label: 'Left side'}]} />
      <Pick
        z={z}
        value={String(settings.share)}
        onPick={v => change({share: Number(v)}).then(() => Agent.forgetSheetPlace())}
        options={[{v: '0.4', label: 'Narrow'}, {v: '0.5', label: 'Half'}, {v: '0.6', label: 'Wide'}]}
      />
      <Pick
        z={z}
        value={textSizeOf(settings)}
        onPick={v => change({textSize: v, large: v === 'large'})}
        options={[{v: 'small', label: 'Small text'}, {v: 'medium', label: 'Medium text'}, {v: 'large', label: 'Large text'}]}
      />
      {p('Where the panel opens. Drag the bar along its top to move it and the strip along its bottom to resize it; it opens where you left it. Choosing a side or width here puts it back. The – button folds it into a small round button that stays on top: tap that to open the panel again, drag it to move it, hold it to close SuperAgent.')}

      {h('Quick questions')}
      {p('Shown on a new chat. Tap one to ask it at once.')}
      <StarterList z={z} list={starters} standard={!settings.starters} onChange={l => change({starters: l})} />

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

      {h('Your words')}
      {p('Names, projects, acronyms and jargon you use, separated by commas or on lines of their own. They help the AI read your handwriting where a word is unusual. Optional.')}
      <TextInput
        value={words}
        onChangeText={setWords}
        onEndEditing={() => change({glossary: words})}
        multiline
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="e.g. Tanaka, Q3 rollout, NAS, zettel"
        placeholderTextColor="#555"
        style={[s.input, {fontSize: z.body, padding: z.pad * 0.6, minHeight: z.body * 4, textAlignVertical: 'top'}]}
      />
      <Button label="Save" onPress={() => change({glossary: words})} z={z} disabled={words === settings.glossary} style={[s.left, {marginTop: 10}]} />

      {h(`Saved book text: ${bookBytes === null ? '…' : bookBytes < 1024 ? (bookBytes ? `${bookBytes} bytes` : 'none') : bookBytes < 1048576 ? `${Math.round(bookBytes / 1024)} KB` : `${(bookBytes / 1048576).toFixed(1)} MB`}`)}
      {p('To answer questions about a whole PDF or book, the AI reads its text once and keeps it while the book stays open. It is deleted when you open SuperAgent on a different file, or when the tablet restarts. It stays on this Supernote and never syncs.')}
      {p('Clearing it now is safe: nothing of yours is lost. The next question about a whole book just takes longer while its text is read again.')}
      <Button label="Clear now" onPress={clearBooks} z={z} disabled={!bookBytes} style={s.left} />

      {h('Chats')}
      <Button label={sure ? 'Tap again to delete every chat' : 'Delete all chats'} onPress={clearChats} z={z} style={s.left} />

      {h('Privacy')}
      {p('Questions, and the pages or text you attach, go from this Supernote straight to the service you chose, with your key. Nothing goes anywhere else. Chats are saved only on this Supernote.')}
    </ScrollView>
      {msg ? (
        <View style={[s.msg, {padding: z.pad * 0.6}]}>
          <View style={ui.grow}>
            <Lines style={{fontSize: z.small, color: '#000'}}>{msg}</Lines>
          </View>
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
  if (!usable.length) return <Lines style={small}>Add a key for a service above first.</Lines>;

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
      {!keys[svc] ? <Lines style={small}>{`No key for ${service(svc).name}: add one above, or pick a service here.`}</Lines> : null}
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
          {matching.length > SHOWN ? <Lines style={small}>{`…and ${matching.length - SHOWN} more: type to narrow the list.`}</Lines> : null}
          {svc === 'anthropic' ? (
            <Lines style={small}>{CLAUDE_MODELS.find(m => m.id === value.model)?.blurb ?? ''}</Lines>
          ) : (
            <View>
              <Lines style={small}>
                {loading === svc
                  ? 'Reading the models…'
                  : value.model
                  ? `Using ${value.model}. It must be able to read pictures, as pages are sent as pictures.`
                  : 'Choose a model.'}
              </Lines>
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

/** The quick questions: each can be removed, new ones added, and the standard ones brought back. */
function StarterList({z, list, standard, onChange}: {z: Sizes; list: Starter[]; standard: boolean; onChange: (l: Starter[] | null) => void}) {
  const [label, setLabel] = useState('');
  const [ask, setAsk] = useState('');
  const add = () => {
    if (!label.trim() || !ask.trim()) return;
    onChange([...list, {label: label.trim(), ask: ask.trim()}]);
    setLabel('');
    setAsk('');
  };
  return (
    <View>
      {list.map((x, i) => (
        <View key={i} style={[s.starter, {paddingVertical: z.pad * 0.4}]}>
          <View style={{flex: 1, marginRight: 10}}>
            <Lines style={{fontSize: z.small, fontWeight: 'bold', color: '#000'}}>{x.label}</Lines>
            <Lines style={{fontSize: z.small, color: '#000'}} numberOfLines={2}>
              {x.ask}
            </Lines>
          </View>
          <Chip label="Remove" z={z} onPress={() => onChange(list.filter((_, j) => j !== i))} />
        </View>
      ))}
      <TextInput
        value={label}
        onChangeText={setLabel}
        placeholder="Name, e.g. Translate"
        placeholderTextColor="#555"
        style={[s.input, s.flat, {fontSize: z.body, padding: z.pad * 0.5, marginTop: z.pad * 0.6}]}
      />
      <TextInput
        value={ask}
        onChangeText={setAsk}
        placeholder="The question, e.g. Translate this into French."
        placeholderTextColor="#555"
        multiline
        style={[s.input, s.flat, {fontSize: z.body, padding: z.pad * 0.5, marginTop: 10, minHeight: z.body * 3, textAlignVertical: 'top'}]}
      />
      <View style={[s.row, {marginTop: 10}]}>
        <Button label="Add" onPress={add} z={z} disabled={!label.trim() || !ask.trim()} />
        {!standard ? <Button label="Back to the standard ones" onPress={() => onChange(null)} z={z} style={{marginLeft: 12}} /> : null}
      </View>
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
