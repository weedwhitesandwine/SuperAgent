// Earlier conversations: open one to carry on, or delete it.
import React, {useEffect, useState} from 'react';
import {ScrollView, StyleSheet, TouchableOpacity, View} from 'react-native';
import {Choice, fromSpeaker} from './services';
import {update} from './session';
import {Chat, ChatSummary, deleteChat, listChats, loadChat} from './store';
import {Chip, Lines, Sizes} from './ui';

function when(t: number): string {
  const d = new Date(t);
  const today = new Date();
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === today.toDateString()) return `Today ${hm}`;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getDate()} ${months[d.getMonth()]} ${hm}`;
}

function fileName(path: string): string {
  const base = path.split('/').pop() || '';
  return base.replace(/\.(note|pdf|epub|docx?|txt|cbz|mobi|fb2|xps)$/i, '');
}

/** The model that last answered in a chat, if it can still be used. */
function lastModel(c: Chat): Choice | null {
  for (let i = c.turns.length - 1; i >= 0; i--) {
    const t = c.turns[i];
    if (t.role === 'assistant' && t.model) return fromSpeaker(t.model);
  }
  return null;
}

/** `resume`: switch answers back to the model a reopened chat was using. */
export function Chats({z, back, resume}: {z: Sizes; back: () => void; resume: (c: Choice) => Promise<void>}) {
  const [items, setItems] = useState<ChatSummary[] | null>(null);

  useEffect(() => {
    listChats().then(setItems);
  }, []);

  const open = async (id: string) => {
    const c = await loadChat(id);
    if (c) {
      const was = lastModel(c);
      if (was) await resume(was).catch(() => undefined);
      update({chat: c, notice: null});
    }
    back();
  };

  const remove = async (id: string) => {
    const c = await loadChat(id);
    if (c) await deleteChat(c);
    setItems((items ?? []).filter(x => x.id !== id));
  };

  return (
    <ScrollView contentContainerStyle={{padding: z.pad}}>
      <Lines style={{fontSize: z.title, fontWeight: 'bold', color: '#000', marginBottom: z.pad}}>Chats</Lines>
      {items === null ? (
        <Lines style={{fontSize: z.body, color: '#000'}}>…</Lines>
      ) : items.length === 0 ? (
        <Lines style={{fontSize: z.body, color: '#000'}}>No chats yet.</Lines>
      ) : (
        items.map(c => (
          <View key={c.id} style={[s.row, {paddingVertical: z.pad * 0.7}]}>
            <TouchableOpacity style={s.grow} onPress={() => open(c.id)} activeOpacity={0.6}>
              <Lines style={{fontSize: z.body, fontWeight: 'bold', color: '#000'}} numberOfLines={2}>
                {c.title}
              </Lines>
              <Lines style={{fontSize: z.small, color: '#000', marginTop: 4}} numberOfLines={1}>
                {when(c.updated)}
                {c.file ? ` · ${fileName(c.file)}` : ''}
              </Lines>
            </TouchableOpacity>
            <Chip label="Delete" z={z} onPress={() => remove(c.id)} />
          </View>
        ))
      )}
      <Lines style={{fontSize: z.small, color: '#000', marginTop: z.pad}}>The 30 most recent chats are kept, on this Supernote only.</Lines>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', borderBottomWidth: 2, borderBottomColor: '#000'},
  grow: {flex: 1, marginRight: 12},
});
