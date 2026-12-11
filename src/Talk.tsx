// The conversation: questions, answers as they arrive, what the AI made, and
// the box to ask in.
import React, {useEffect, useRef, useState} from 'react';
import {Image, ScrollView, StyleSheet, TextInput, View} from 'react-native';
import {STANDARD_STARTERS} from './ai';
import {pagesCost, service, spentLabel} from './services';
import {pageAttachment, pageCount, whereNow} from './context';
import {canOpen, chatSpent, giveBackFocus, retry, saveAsNotebook, send, stopAnswer} from './conversation';
import {notebookOnTemplate} from './maker';
import {Markdown, plain, translationIn, unmarked} from './markdown';
import {awake, Agent} from './native';
import {hasStarter, notesKind, openFile} from './notebook';
import {putOnPage} from './onpage';
import {current, Origin, update} from './session';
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

  // ---- several pages at once: a range, or the whole notebook ----
  const [range, setRange] = useState<{o: Origin; total: number; from: number; to: number} | null>(null);
  const [adding, setAdding] = useState(false);

  const chooseRange = async () => {
    try {
      await giveBackFocus();
      const here = await whereNow();
      const total = await pageCount(here);
      if (!total) {
        update({notice: {text: 'The tablet did not say how many pages this file has. Add pages one at a time with “+ This page”.'}});
        return;
      }
      const from = Math.min(here.page, total - 1);
      setRange({o: here, total, from, to: Math.min(total - 1, from + 4)});
    } catch (e: any) {
      update({notice: {text: `Could not read the file: ${e?.message ?? e}`}});
    }
  };

  // Keep from ≤ to, both within the file, and at most MAX_PAGES apart.
  const moveRange = (which: 'from' | 'to', by: number) => {
    if (!range) return;
    let {from, to} = range;
    const last = range.total - 1;
    if (which === 'from') {
      from = Math.max(0, Math.min(last, from + by));
      if (to < from) to = from;
      if (to - from >= MAX_PAGES) to = from + MAX_PAGES - 1;
    } else {
      to = Math.max(0, Math.min(last, to + by));
      if (from > to) from = to;
      if (to - from >= MAX_PAGES) from = to - MAX_PAGES + 1;
    }
    setRange({...range, from, to});
  };

  const addRange = async (from: number, to: number) => {
    const r = range;
    if (!r || adding) return;
    setRange(null);
    setAdding(true);
    try {
      let waiting = current().waiting.map(w => (w.kind === 'page' ? {...w, picked: true} : w));
      const otherFiles = waiting.some(w => w.kind === 'page' && w.file && w.file !== r.o.file);
      const name = (r.o.file.split('/').pop() || '').replace(/\.[^.]+$/, '');
      const wanted: number[] = [];
      for (let p = from; p <= to; p++) if (!waiting.some(w => w.kind === 'page' && w.file === r.o.file && w.page === p)) wanted.push(p);
      for (let i = 0; i < wanted.length; i++) {
        update({notice: {text: `Getting page ${wanted[i] + 1} (${i + 1} of ${wanted.length})…`}});
        const a = {...(await pageAttachment({...r.o, page: wanted[i]})), picked: true};
        if (otherFiles) a.label += ' · ' + name;
        waiting = [...waiting, a];
        update({waiting});
      }
      const pages = waiting.filter(w => w.kind === 'page').length;
      const already = to - from + 1 - wanted.length;
      const parts = [wanted.length ? `${wanted.length} page${wanted.length === 1 ? '' : 's'} added.` : 'Those pages were already attached.'];
      if (wanted.length && already) parts.push(`${already} ${already === 1 ? 'was' : 'were'} already attached.`);
      const most = service(settings.model.service).maxPictures;
      if (most && pages > most)
        parts.push(`${who} looks at no more than ${most} page pictures per question, so only the last ${most} will be seen${r.o.app === 'DOC' ? ' (the text of every page still goes)' : ''}.`);
      const cost = pagesCost(settings.model, pages);
      if (cost && pages > 1) parts.push(`Showing ${pages} pages costs ${cost} for each question you ask with them, on top of the answer.`);
      update({origin: r.o, notice: {text: parts.join(' ')}});
    } catch (e: any) {
      update({notice: {text: `Could not get the pages: ${e?.message ?? e}`}});
    } finally {
      setAdding(false);
    }
  };

  const unattach = (group: Attachment[]) => update({waiting: current().waiting.filter(w => !group.includes(w))});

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
                ? 'SuperAgent talks to Claude, ChatGPT, Gemini, Grok, Mistral and others with your own key, straight from this Supernote. Settings explains how to add one.'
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
        {range ? (
          <View style={[s.card, {padding: z.pad * 0.6, marginBottom: z.pad * 0.5}]}>
            <Lines style={{fontSize: z.small, color: '#000', marginBottom: z.pad * 0.4}}>
              Which pages? This {range.o.app === 'NOTE' ? 'notebook' : 'document'} has {range.total}. Up to {MAX_PAGES} at a time.
            </Lines>
            <View style={[ui.wrap, {alignItems: 'center'}]}>
              <Lines style={{fontSize: z.body, color: '#000', marginRight: 10, marginBottom: 10}}>From</Lines>
              <Chip label="−" z={z} onPress={() => moveRange('from', -1)} />
              <Lines style={{fontSize: z.body, fontWeight: 'bold', color: '#000', marginRight: 10, marginBottom: 10, minWidth: z.body * 1.5, textAlign: 'center'}}>{range.from + 1}</Lines>
              <Chip label="+" z={z} onPress={() => moveRange('from', 1)} />
              <Lines style={{fontSize: z.body, color: '#000', marginLeft: 6, marginRight: 10, marginBottom: 10}}>to</Lines>
              <Chip label="−" z={z} onPress={() => moveRange('to', -1)} />
              <Lines style={{fontSize: z.body, fontWeight: 'bold', color: '#000', marginRight: 10, marginBottom: 10, minWidth: z.body * 1.5, textAlign: 'center'}}>{range.to + 1}</Lines>
              <Chip label="+" z={z} onPress={() => moveRange('to', 1)} />
            </View>
            <View style={ui.wrap}>
              <Chip label={range.to === range.from ? `Add page ${range.from + 1}` : `Add ${range.to - range.from + 1} pages`} z={z} on onPress={() => addRange(range.from, range.to)} />
              {range.total > 1 && range.total <= MAX_PAGES ? (
                <Chip label={range.o.app === 'NOTE' ? 'Whole notebook' : 'Whole document'} z={z} onPress={() => addRange(0, range.total - 1)} />
              ) : null}
              <Chip label="Cancel" z={z} onPress={() => setRange(null)} />
            </View>
          </View>
        ) : null}
        <View style={ui.wrap}>
          {chipGroups(st.waiting).map((g, i) => (
            <Chip key={i} label={groupLabel(g)} z={z} on onRemove={() => unattach(g)} />
          ))}
          {st.origin && !adding && !range && <Chip label="+ This page" z={z} onPress={addPage} />}
          {st.origin && !adding && !range && <Chip label="+ Pages…" z={z} onPress={chooseRange} />}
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

/** Pages added at once: at most this many, so a question can't quietly cost a lot. */
const MAX_PAGES = 20;

/** Attachments as chips: pages picked one after another from the same file share one chip. */
function chipGroups(list: Attachment[]): Attachment[][] {
  const out: Attachment[][] = [];
  for (const a of list) {
    const g = out[out.length - 1];
    const prev = g?.[g.length - 1];
    if (prev && a.kind === 'page' && prev.kind === 'page' && a.picked && prev.picked && a.file && a.file === prev.file && a.page === (prev.page ?? -2) + 1) g.push(a);
    else out.push([a]);
  }
  return out;
}

function groupLabel(g: Attachment[]): string {
  if (g.length === 1) return g[0].label;
  return g[0].label.replace(/^Page \d+/, `Pages ${(g[0].page ?? 0) + 1}–${(g[g.length - 1].page ?? 0) + 1}`);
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
        {others.length > 0 && <Lines style={{fontSize: z.small * 0.9, color: '#000', marginBottom: 4}}>with {chipGroups(others).map(groupLabel).join(' · ')}</Lines>}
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
