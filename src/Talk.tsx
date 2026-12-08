// The conversation: questions, answers as they arrive, what the AI made, and
// the box (or pen pad) to ask in.
import React, {useEffect, useRef, useState} from 'react';
import {Image, requireNativeComponent, ScrollView, StyleSheet, Text, TextInput, View, ViewStyle} from 'react-native';
import {STANDARD_STARTERS} from './ai';
import {service} from './services';
import {pageAttachment, whereNow} from './context';
import {giveBackFocus, retry, saveAsNotebook, send, stopAnswer} from './conversation';
import {notebookOnTemplate} from './maker';
import {Markdown, plain} from './markdown';
import {awake, Agent} from './native';
import {hasStarter, openFile} from './notebook';
import {putOnPage} from './onpage';
import {current, update} from './session';
import {Attachment, Made, picturesDir, Settings, stamp, Turn} from './store';
import {Button, Chip, Sizes, ui} from './ui';

const InkPad = requireNativeComponent<{style?: ViewStyle}>('AgentInkPad');

export function Talk({z, hasKey, settings, openSettings}: {z: Sizes; hasKey: boolean; settings: Settings; openSettings: () => void}) {
  const st = current();
  const who = service(settings.model.service).short;
  const chat = st.chat;
  const [draft, setDraft] = useState(st.prompt);
  const [pen, setPen] = useState(false);
  const scroller = useRef<ScrollView>(null);
  const [needStarter, setNeedStarter] = useState(false);
  useEffect(() => {
    if (current().origin?.app === 'DOC') hasStarter().then(h => setNeedStarter(!h));
    else setNeedStarter(false);
  }, [st.origin]);

  // A lasso or selection button pressed while the panel is open fills the box.
  useEffect(() => {
    if (st.prompt) setDraft(st.prompt);
  }, [st.prompt]);

  const turns = chat?.turns ?? [];
  const busy = !!st.running || !!st.making;
  const starters = settings.starters ?? STANDARD_STARTERS;

  const go = async (q: string) => {
    if (busy) return;
    if (pen) {
      const path = (await picturesDir()) + `writing-${stamp()}.png`;
      const wrote = await Agent.padSave(path);
      if (!wrote && !q.trim()) {
        update({notice: {text: 'Write your question on the pad first.'}});
        return;
      }
      await Agent.padClear();
      setDraft('');
      send(q.trim(), wrote ? [{kind: 'writing', label: 'Your writing', picture: path}] : []);
      return;
    }
    if (!q.trim() && st.waiting.length === 0) return;
    setDraft('');
    send(q.trim());
  };

  const addPage = async () => {
    try {
      await giveBackFocus();
      const here = await whereNow();
      const a = await pageAttachment(here);
      update({origin: here, waiting: [...current().waiting.filter(w => w.kind !== 'page'), a]});
    } catch (e: any) {
      update({notice: {text: `Could not get the page: ${e?.message ?? e}`}});
    }
  };

  const unattach = (a: Attachment) => update({waiting: current().waiting.filter(w => w !== a)});

  return (
    <View style={s.fill}>
      <ScrollView
        ref={scroller}
        style={s.fill}
        contentContainerStyle={{padding: z.pad, paddingBottom: z.pad * 2}}
        onContentSizeChange={() => scroller.current?.scrollToEnd({animated: false})}
        keyboardShouldPersistTaps="handled">
        {!hasKey ? (
          <View style={[s.card, {padding: z.pad}]}>
            <Text style={{fontSize: z.body, fontWeight: 'bold', color: '#000'}}>
              {settings.model.model ? `Add your ${who} API key to start` : `Choose a ${who} model to start`}
            </Text>
            <Text style={{fontSize: z.small, color: '#000', marginTop: 8, marginBottom: z.pad}}>
              {settings.model.model
                ? 'SuperAgent talks to Claude, Mistral, OpenAI, Gemini and others with your own key, straight from this Supernote. Settings explains how to add one.'
                : `In Settings, under “Answers come from”, pick one of ${who}’s models or type its name.`}
            </Text>
            <Button label="Open Settings" onPress={openSettings} z={z} solid />
          </View>
        ) : turns.length === 0 && !busy ? (
          <View>
            <Text style={{fontSize: z.title, fontWeight: 'bold', color: '#000'}}>What would you like to know?</Text>
            <Text style={{fontSize: z.small, color: '#000', marginTop: 8, marginBottom: z.pad}}>
              {who} sees what's in the chips below the conversation. Ask anything, or start with one of these:
            </Text>
            {needStarter ? (
              <View style={[s.card, {padding: z.pad * 0.6, marginBottom: z.pad}]}>
                <Text style={{fontSize: z.small, color: '#000'}}>
                  First time? Open SuperAgent once inside any notebook (tap its button there). After that it can also make notebooks while you read PDFs and books.
                </Text>
              </View>
            ) : null}
            <View style={ui.wrap}>
              {starters.map(x => (
                <Chip key={x.label} label={x.label} z={z} onPress={() => go(x.ask)} />
              ))}
            </View>
          </View>
        ) : (
          turns.map((t, i) => <TurnView key={i} t={t} z={z} last={i === turns.length - 1} canPut={(st.origin?.app ?? chat?.app) === 'NOTE'} near={lassoBefore(turns, i)} />)
        )}
        {busy && (
          <View style={{marginTop: z.pad}}>
            <Text style={[s.who, {fontSize: z.small * 0.85}]}>{st.making ? 'MAKING' : `${who.toUpperCase()} · WRITING…`}</Text>
            {st.making ? (
              <Text style={{fontSize: z.body, color: '#000'}}>{st.making}</Text>
            ) : st.live ? (
              <Markdown text={st.live} size={z.body} />
            ) : (
              <Text style={{fontSize: z.body, color: '#000'}}>…</Text>
            )}
            {st.running ? <Button label="Stop" onPress={stopAnswer} z={z} style={{alignSelf: 'flex-start', marginTop: z.pad * 0.6}} /> : null}
          </View>
        )}
      </ScrollView>

      <View style={[s.footer, {padding: z.pad * 0.75}]}>
        {st.notice && (
          <View style={[s.notice, {padding: z.pad * 0.5, marginBottom: z.pad * 0.5}]}>
            <Text style={{flex: 1, fontSize: z.small, color: '#000'}}>{st.notice.text}</Text>
            {st.notice.open ? <Chip label="Open" z={z} onPress={() => openFile(st.notice!.open!)} /> : null}
            <Chip label="✕" z={z} onPress={() => update({notice: null})} />
          </View>
        )}
        <View style={ui.wrap}>
          {st.waiting.map((a, i) => (
            <Chip key={i} label={a.label} z={z} on onRemove={() => unattach(a)} />
          ))}
          {!st.waiting.some(a => a.kind === 'page') && st.origin && <Chip label="+ This page" z={z} onPress={addPage} />}
          <Chip label={pen ? '⌨ Type instead' : '✍ Write instead'} z={z} onPress={() => setPen(!pen)} />
          {pen && <Chip label="Clear pad" z={z} onPress={() => Agent.padClear()} />}
        </View>
        <View style={s.askRow}>
          {pen ? (
            <View style={[s.pad, {height: z.body * 9}]}>
              <InkPad style={s.fill} />
            </View>
          ) : (
            <TextInput
              onFocus={() => Agent.fitKeyboard()}
              onBlur={() => Agent.fitKeyboard()}
              value={draft}
              onChangeText={setDraft}
              placeholder={turns.length ? 'Ask a follow-up' : `Ask ${who}`}
              placeholderTextColor="#555"
              multiline
              style={[s.input, {fontSize: z.body, minHeight: z.body * 2.6, maxHeight: z.body * 8, padding: z.pad * 0.6}]}
            />
          )}
          <Button label="Ask" onPress={() => go(draft)} z={z} solid disabled={busy || !hasKey} style={{marginLeft: 12, minWidth: z.body * 4}} />
        </View>
      </View>
    </View>
  );
}

/** The lasso a reply answers, so "Put on page" can place it under that writing. */
function lassoBefore(turns: Turn[], i: number): Attachment | undefined {
  for (let j = i - 1; j >= 0; j--) {
    const t = turns[j];
    if (t.role === 'user') return t.attached.find(a => a.kind === 'lasso');
  }
  return undefined;
}

function TurnView({t, z, last, canPut, near}: {t: Turn; z: Sizes; last: boolean; canPut: boolean; near?: Attachment}) {
  if (t.role === 'user') {
    const writing = t.attached.find(a => a.kind === 'writing');
    const others = t.attached.filter(a => a.kind !== 'writing');
    return (
      <View style={[s.question, {padding: z.pad * 0.7, marginTop: z.pad}]}>
        {others.length > 0 && <Text style={{fontSize: z.small * 0.9, color: '#000', marginBottom: 4}}>with {others.map(a => a.label).join(' · ')}</Text>}
        {writing?.picture ? <Image source={{uri: 'file://' + writing.picture}} style={s.writing} resizeMode="contain" fadeDuration={0} /> : null}
        {t.text || !writing ? <Text style={{fontSize: z.body, color: '#000'}}>{t.text || 'What do you make of this?'}</Text> : null}
      </View>
    );
  }
  if (t.role === 'tool') {
    return (
      <View>
        {t.made.map((m, i) => (
          <MadeCard key={i} m={m} z={z} />
        ))}
      </View>
    );
  }
  const copy = async () => {
    await Agent.copy(plain(t.text));
    update({notice: {text: 'Copied. Paste it into a text box or any app.'}});
  };
  const put = async () => {
    await giveBackFocus();
    update({notice: {text: 'Putting it on the page…'}});
    const problem = await putOnPage(plain(t.text), near);
    update({notice: {text: problem ?? 'Added to the page, below the writing. Lasso it to move it.'}});
  };
  if (!t.text && !t.note && t.blocks.length) return null; // a reply that only asked to make something
  return (
    <View style={{marginTop: z.pad}}>
      <Text style={[s.who, {fontSize: z.small * 0.85}]}>{t.model ? t.model.toUpperCase() : 'ANSWER'}</Text>
      {t.text ? <Markdown text={t.text} size={z.body} /> : null}
      {t.note ? <Text style={{fontSize: z.small, fontStyle: 'italic', color: '#000', marginTop: 8}}>{t.note}</Text> : null}
      <View style={[ui.wrap, {marginTop: z.pad * 0.6}]}>
        {t.text ? <Chip label="Copy" z={z} onPress={copy} /> : null}
        {t.text && canPut ? <Chip label="Put on page" z={z} onPress={put} /> : null}
        {t.text ? <Chip label="Save as notebook" z={z} onPress={() => saveAsNotebook(t.text)} /> : null}
        {last && t.blocks.length === 0 ? <Chip label="Try again" z={z} onPress={retry} /> : null}
      </View>
    </View>
  );
}

function MadeCard({m, z}: {m: Made; z: Sizes}) {
  const onTemplate = async () => {
    update({making: 'Making a notebook on it…'});
    try {
      const path = await awake(() => notebookOnTemplate(m));
      update({making: null, notice: {text: `New notebook “${m.title}” in INBOX.`, open: path}});
    } catch (e: any) {
      update({making: null, notice: {text: `Could not make it: ${e?.message ?? e}`}});
    }
  };
  const what = m.kind === 'template' ? 'TEMPLATE' : 'NOTEBOOK';
  return (
    <View style={[s.card, {padding: z.pad * 0.7, marginTop: z.pad}]}>
      <Text style={[s.who, {fontSize: z.small * 0.85}]}>{m.failed ? `${what} NOT MADE` : `${what} MADE`}</Text>
      <Text style={{fontSize: z.body, fontWeight: 'bold', color: '#000'}}>{m.title}</Text>
      {m.failed ? (
        <Text style={{fontSize: z.small, color: '#000', marginTop: 6}}>{m.failed}</Text>
      ) : m.kind === 'template' ? (
        <>
          <Image source={{uri: 'file://' + m.path}} style={s.thumb} resizeMode="contain" fadeDuration={0} />
          <Text style={{fontSize: z.small, color: '#000', marginTop: 6}}>Listed under New notebook → Templates → Customization.</Text>
          <View style={[ui.wrap, {marginTop: 10}]}>
            <Chip label="New notebook with it" z={z} onPress={onTemplate} />
          </View>
        </>
      ) : (
        <>
          <Text style={{fontSize: z.small, color: '#000', marginTop: 6}}>Saved in INBOX.</Text>
          <View style={[ui.wrap, {marginTop: 10}]}>
            <Chip label="Open" z={z} onPress={() => openFile(m.path)} />
          </View>
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  fill: {flex: 1},
  card: {borderWidth: 2, borderColor: '#000', borderRadius: 16},
  who: {fontWeight: 'bold', letterSpacing: 2, color: '#000', marginBottom: 6},
  question: {alignSelf: 'flex-end', maxWidth: '88%', borderWidth: 2, borderColor: '#000', borderRadius: 16, borderBottomRightRadius: 4},
  writing: {width: 420, maxWidth: '100%', height: 160},
  thumb: {width: 180, height: 240, borderWidth: 1, borderColor: '#000', marginTop: 10},
  footer: {borderTopWidth: 2, borderTopColor: '#000', backgroundColor: '#fff'},
  notice: {flexDirection: 'row', alignItems: 'center', borderWidth: 2, borderColor: '#000', borderRadius: 12},
  askRow: {flexDirection: 'row', alignItems: 'flex-end'},
  pad: {flex: 1, borderWidth: 2, borderColor: '#000', borderRadius: 12, overflow: 'hidden'},
  input: {flex: 1, borderWidth: 2, borderColor: '#000', borderRadius: 12, color: '#000', textAlignVertical: 'top'},
});
