// Earlier conversations: open one to carry on, or delete it.
import React, {useEffect, useState} from 'react';
import {ScrollView, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {update} from './session';
import {ChatSummary, deleteChat, listChats, loadChat} from './store';
import {Chip, Sizes} from './ui';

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

export function Chats({z, back}: {z: Sizes; back: () => void}) {
  const [items, setItems] = useState<ChatSummary[] | null>(null);

  useEffect(() => {
    listChats().then(setItems);
  }, []);

  const open = async (id: string) => {
    const c = await loadChat(id);
    if (c) update({chat: c, notice: null});
    back();
  };

  const remove = async (id: string) => {
    const c = await loadChat(id);
    if (c) await deleteChat(c);
    setItems((items ?? []).filter(x => x.id !== id));
  };

  return (
    <ScrollView contentContainerStyle={{padding: z.pad}}>
      <Text style={{fontSize: z.title, fontWeight: 'bold', color: '#000', marginBottom: z.pad}}>Chats</Text>
      {items === null ? (
        <Text style={{fontSize: z.body, color: '#000'}}>…</Text>
      ) : items.length === 0 ? (
        <Text style={{fontSize: z.body, color: '#000'}}>No chats yet.</Text>
      ) : (
        items.map(c => (
          <View key={c.id} style={[s.row, {paddingVertical: z.pad * 0.7}]}>
            <TouchableOpacity style={s.grow} onPress={() => open(c.id)} activeOpacity={0.6}>
              <Text style={{fontSize: z.body, fontWeight: 'bold', color: '#000'}} numberOfLines={2}>
                {c.title}
              </Text>
              <Text style={{fontSize: z.small, color: '#000', marginTop: 4}} numberOfLines={1}>
                {when(c.updated)}
                {c.file ? ` · ${fileName(c.file)}` : ''}
              </Text>
            </TouchableOpacity>
            <Chip label="Delete" z={z} onPress={() => remove(c.id)} />
          </View>
        ))
      )}
      <Text style={{fontSize: z.small, color: '#000', marginTop: z.pad}}>The 30 most recent chats are kept, on this Supernote only.</Text>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', borderBottomWidth: 2, borderBottomColor: '#000'},
  grow: {flex: 1, marginRight: 12},
});
