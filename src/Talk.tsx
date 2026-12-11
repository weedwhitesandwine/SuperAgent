// The conversation: questions, answers as they arrive, what the AI made, and
// the box to ask in.
import React, {useEffect, useRef, useState} from 'react';
import {Image, ScrollView, StyleSheet, TextInput, View} from 'react-native';
import {STANDARD_STARTERS} from './ai';
import {service, spentLabel} from './services';
import {pageAttachment, whereNow} from './context';
import {canOpen, chatSpent, giveBackFocus, retry, saveAsNotebook, send, stopAnswer} from './conversation';
import {notebookOnTemplate} from './maker';
import {Markdown, plain, translationIn, unmarked} from './markdown';
import {awake, Agent} from './native';
import {hasStarter, notesKind, openFile} from './notebook';
import {putOnPage} from './onpage';
import {current, update} from './session';
import {Attachment, Made, Settings, Turn} from './store';
import {Button, Chip, Lines, Sizes, ui} from './ui';

export function Talk({z, hasKey, settings, openSettings}: {z: Sizes; hasKey: boolean; settings: Settings; openSettings: () => void}) {
  const st = current();
  const who = service(settings.model.service).short;
  const chat = st.chat;
  const [draft, setDraft] = useState(st.prompt);
  // Folding the panel into the bubble unmounts it: keep a half-written question for when it opens again.
  const draftNow = useRef(draft);
  draftNow.current = draft;
  useEffect(
    () => () => {
      if (draftNow.current.trim()) update({prompt: draftNow.current});
    },
    [],
  );
  const scroller = useRef<ScrollView>(null);
  const [needStarter, setNeedStarter] = useState(false);
  useEffect(() => {
    if (current().origin?.app === 'DOC') hasStarter().then(h => setNeedStarter(!h));
    else setNeedStarter(false);
  }, [st.origin]);

  // A lasso or selection button pressed while the panel is open fills the box.
  useEffect(() => {
    if (!st.prompt) return;
    setDraft(st.prompt);
    update({prompt: ''}); // taken: the same question can be put in the box again later
  }, [st.prompt]);

  const turns = chat?.turns ?? [];
  const busy = !!st.running || !!st.making || !!st.reading;
  const starters = settings.starters ?? STANDARD_STARTERS;
  const total = chatSpent(chat);

  const go = async (q: string) => {
    if (busy) return;
    if (!q.trim() && st.waiting.length === 0) return;
    setDraft('');
    send(q.trim());
  };

  const addPage = async () => {
    try {
      await giveBackFocus();
      const here = await whereNow();
      // Once a page is added by hand, every page chip showing is kept as picked:
      // the page that came along when the panel opened stays with the others.
      const waiting = current().waiting.map(w => (w.kind === 'page' ? {...w, picked: true} : w));
      if (waiting.some(w => w.kind === 'page' && w.file === here.file && w.page === here.page)) {
        update({origin: here, waiting, notice: {text: `Page ${here.page + 1} is already attached. Turn to another page and tap “+ This page” to add it.`}});
        return;
      }
      const a = {...(await pageAttachment(here)), picked: true};
      // Pages from more than one file: say which file on each chip.
      if (waiting.some(w => w.kind === 'page' && w.file && w.file !== here.file)) a.label += ' · ' + (here.file.split('/').pop() || '').replace(/\.[^.]+$/, '');
      update({origin: here, notice: null, waiting: [...waiting, a]});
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
            <Lines style={{fontSize: z.body, fontWeight: 'bold', color: '#000'}}>
              {settings.model.model ? `Add your ${who} API key to start` : `Choose a ${who} model to start`}
            </Lines>
            <Lines style={{fontSize: z.small, color: '#000', marginTop: 8, marginBottom: z.pad}}>
              {settings.model.model
                ? 'SuperAgent talks to Claude or Mistral with your own key, straight from this Supernote. Settings explains how to add one.'
                : `In Settings, under “Answers come from”, pick one of ${who}’s models or type its name.`}
            </Lines>
            <Button label="Open Settings" onPress={openSettings} z={z} solid />
          </View>
        ) : turns.length === 0 && !busy ? (
          <View>
            <Lines style={{fontSize: z.title, fontWeight: 'bold', color: '#000'}}>What would you like to know?</Lines>
            <Lines style={{fontSize: z.small, color: '#000', marginTop: 8, marginBottom: z.pad}}>
              {who} is shown what's listed just above the question box, such as Page 1 (tap its ✕ to leave it out). Ask anything, or start with one of these:
            </Lines>
            {needStarter ? (
              <View style={[s.card, {padding: z.pad * 0.6, marginBottom: z.pad}]}>
                <Lines style={{fontSize: z.small, color: '#000'}}>
                  First time? Open SuperAgent once inside any notebook (tap its button there). After that it can also make notebooks while you read PDFs and books.
                </Lines>
              </View>
            ) : null}
            <View style={ui.wrap}>
              {starters.map(x => (
                <Chip key={x.label} label={x.label} z={z} onPress={() => go(x.ask)} />
              ))}
            </View>
          </View>
        ) : (
          turns.map((t, i) => <TurnView key={i} t={t} z={z} saveAs={SAVE_LABEL[settings.notesAs ?? 'note']} last={i === turns.length - 1} canPut={(st.origin?.app ?? chat?.app) === 'NOTE'} near={lassoBefore(turns, i)} />)
        )}
        {!busy && turns.length > 0 && total ? (
          <Lines style={{fontSize: z.small * 0.9, color: '#000', marginTop: z.pad}}>This chat so far: {spentLabel(total)}</Lines>
        ) : null}
        {busy && (
          <View style={{marginTop: z.pad}}>
            <Lines style={[s.who, {fontSize: z.small * 0.85}]}>{st.reading ? `${who.toUpperCase()} · LOOKING` : st.making ? 'MAKING' : `${who.toUpperCase()} · WRITING…`}</Lines>
            {st.reading || st.making ? (
              <Lines style={{fontSize: z.body, color: '#000'}}>{st.reading || st.making}</Lines>
            ) : st.live ? (
              <Markdown text={unmarked(st.live).replace(/<\/?[a-z]*$/, '')} size={z.body} />
            ) : (
              <Lines style={{fontSize: z.body, color: '#000'}}>…</Lines>
            )}
            {st.running || st.reading ? <Button label="Stop" onPress={stopAnswer} z={z} style={{alignSelf: 'flex-start', marginTop: z.pad * 0.6}} /> : null}
          </View>
        )}
      </ScrollView>

      <View style={[s.footer, {padding: z.pad * 0.75}]}>
        {st.notice && (
          <View style={[s.notice, {padding: z.pad * 0.5, marginBottom: z.pad * 0.5}]}>
            <View style={ui.grow}>
              <Lines style={{fontSize: z.small, color: '#000'}}>{st.notice.text}</Lines>
            </View>
            {st.notice.open ? <Chip label="Open" z={z} onPress={() => openFile(st.notice!.open!)} /> : null}
            <Chip label="✕" z={z} onPress={() => update({notice: null})} />
          </View>
        )}
        <View style={ui.wrap}>
          {st.waiting.map((a, i) => (
            <Chip key={i} label={a.label} z={z} on onRemove={() => unattach(a)} />
          ))}
          {st.origin && <Chip label="+ This page" z={z} onPress={addPage} />}
        </View>
        <View style={s.askRow}>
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

const SAVE_LABEL = {note: 'Save as notebook', md: 'Save as Markdown', txt: 'Save as text', pdf: 'Save as PDF'};

function TurnView({t, z, saveAs, last, canPut, near}: {t: Turn; z: Sizes; saveAs: string; last: boolean; canPut: boolean; near?: Attachment}) {
  if (t.role === 'user') {
    const writing = t.attached.find(a => a.kind === 'writing');
    const others = t.attached.filter(a => a.kind !== 'writing');
    return (
      <View style={[s.question, {padding: z.pad * 0.7, marginTop: z.pad}]}>
        {others.length > 0 && <Lines style={{fontSize: z.small * 0.9, color: '#000', marginBottom: 4}}>with {others.map(a => a.label).join(' · ')}</Lines>}
        {writing?.picture ? <Image source={{uri: 'file://' + writing.picture}} style={s.writing} resizeMode="contain" fadeDuration={0} /> : null}
        {t.text || !writing ? <Lines style={{fontSize: z.body, color: '#000'}}>{t.text || 'What do you make of this?'}</Lines> : null}
        {t.text ? (
          <View style={[ui.wrap, {marginTop: z.pad * 0.4, marginBottom: -10}]}>
            <Chip label="Reuse question" z={z} onPress={() => update({prompt: t.text})} />
          </View>
        ) : null}
      </View>
    );
  }
  if (t.role === 'tool') {
    return (
      <View>
        {(t.looked ?? []).map((l, i) => (
          <Lines key={`l${i}`} style={{fontSize: z.small * 0.9, fontStyle: 'italic', color: '#000', marginTop: 6}}>
            ↳ {l}
          </Lines>
        ))}
        {t.made.map((m, i) => (
          <MadeCard key={i} m={m} z={z} />
        ))}
      </View>
    );
  }
  const shown = unmarked(t.text);
  const translation = translationIn(t.text);
  const copy = async () => {
    await Agent.copy(plain(shown));
    update({notice: {text: 'Copied. Paste it into a text box or any app.'}});
  };
  const put = async (what: string) => {
    await giveBackFocus();
    update({notice: {text: 'Putting it on the page…'}});
    const problem = await putOnPage(plain(what), near);
    update({notice: {text: problem ?? 'Added to the page, below the writing. Lasso it to move it.'}});
  };
  if (!t.text && !t.note && t.blocks.length) return null; // a reply that only asked to make something
  return (
    <View style={{marginTop: z.pad}}>
      <Lines style={[s.who, {fontSize: z.small * 0.85}]}>{t.model ? t.model.toUpperCase() : 'ANSWER'}</Lines>
      {t.text ? <Markdown text={shown} size={z.body} /> : null}
      {t.note ? <Lines style={{fontSize: z.small, fontStyle: 'italic', color: '#000', marginTop: 8}}>{t.note}</Lines> : null}
      {t.spent ? <Lines style={{fontSize: z.small * 0.9, color: '#000', marginTop: 6}}>{spentLabel(t.spent)}</Lines> : null}
      <View style={[ui.wrap, {marginTop: z.pad * 0.6}]}>
        {t.text ? <Chip label="Copy" z={z} onPress={copy} /> : null}
        {translation && canPut ? <Chip label="Put translation on page" z={z} onPress={() => put(translation)} /> : null}
        {t.text && canPut ? <Chip label={translation ? 'Put whole answer on page' : 'Put on page'} z={z} onPress={() => put(shown)} /> : null}
        {t.text ? <Chip label={saveAs} z={z} onPress={() => saveAsNotebook(shown)} /> : null}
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
  const what = m.kind === 'template' ? 'TEMPLATE' : notesKind(m.path).toUpperCase();
  return (
    <View style={[s.card, {padding: z.pad * 0.7, marginTop: z.pad}]}>
      <Lines style={[s.who, {fontSize: z.small * 0.85}]}>{m.failed ? `${what} NOT MADE` : `${what} MADE`}</Lines>
      <Lines style={{fontSize: z.body, fontWeight: 'bold', color: '#000'}}>{m.title}</Lines>
      {m.failed ? (
        <Lines style={{fontSize: z.small, color: '#000', marginTop: 6}}>{m.failed}</Lines>
      ) : m.kind === 'template' ? (
        <>
          <Image source={{uri: 'file://' + m.path}} style={s.thumb} resizeMode="contain" fadeDuration={0} />
          <Lines style={{fontSize: z.small, color: '#000', marginTop: 6}}>Listed under New notebook → Templates → Customization.</Lines>
          <View style={[ui.wrap, {marginTop: 10}]}>
            <Chip label="New notebook with it" z={z} onPress={onTemplate} />
          </View>
        </>
      ) : (
        <>
          <Lines style={{fontSize: z.small, color: '#000', marginTop: 6}}>Saved in INBOX.</Lines>
          {canOpen(m.path) ? (
            <View style={[ui.wrap, {marginTop: 10}]}>
              <Chip label="Open" z={z} onPress={() => openFile(m.path)} />
            </View>
          ) : null}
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
  input: {flex: 1, borderWidth: 2, borderColor: '#000', borderRadius: 12, color: '#000', textAlignVertical: 'top'},
});
