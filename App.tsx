// The plugin's own full-screen view. SuperAgent works from its panel, so this
// only says where to find it, should the view ever be opened.
import React from 'react';
import {StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {PluginManager} from 'sn-plugin-lib';
import {Lines} from './src/ui';

export default function App() {
  return (
    <View style={s.page}>
      <Lines style={s.title}>SuperAgent</Lines>
      <Lines style={s.body}>
        Open a note or a document and tap SuperAgent in the toolbar. In a note you can also lasso something and choose Ask AI; in a PDF or book, select text and choose Ask AI.
      </Lines>
      <TouchableOpacity style={s.button} onPress={() => PluginManager.closePluginView()}>
        <Text style={s.buttonText}>Close</Text>
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  page: {flex: 1, backgroundColor: '#fff', padding: 48, justifyContent: 'center'},
  title: {fontSize: 40, fontWeight: 'bold', color: '#000', marginBottom: 20},
  body: {fontSize: 26, lineHeight: 36, color: '#000', marginBottom: 36},
  button: {alignSelf: 'flex-start', borderWidth: 2, borderColor: '#000', borderRadius: 12, paddingHorizontal: 28, paddingVertical: 14},
  buttonText: {fontSize: 24, fontWeight: 'bold', color: '#000'},
});
