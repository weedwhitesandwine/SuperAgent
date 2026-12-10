// A small Markdown renderer for answers on e-ink: headings, lists, quotes, code,
// rules and simple tables, with bold, italic and inline code inside lines.
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Lines, ui} from './ui';

type Block =
  | {k: 'h'; level: number; text: string}
  | {k: 'p'; text: string}
  | {k: 'li'; depth: number; mark: string; text: string}
  | {k: 'quote'; text: string}
  | {k: 'code'; text: string}
  | {k: 'rule'}
  | {k: 'table'; rows: string[][]};

const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^(\s*)[-*+•]\s+(.*)$/;
const NUMBERED = /^(\s*)(\d+)[.)]\s+(.*)$/;
const TASK = /^\[( |x|X)\]\s+/;

export function parse(md: string): Block[] {
  const lines = md.replace(/\r/g, '').split('\n');
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({k: 'p', text: para.join(' ')});
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim().startsWith('```')) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith('```'); i++) body.push(lines[i]);
      out.push({k: 'code', text: body.join('\n')});
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    let m: RegExpMatchArray | null;
    if ((m = line.match(HEADING))) {
      flush();
      out.push({k: 'h', level: m[1].length, text: m[2]});
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      out.push({k: 'rule'});
    } else if ((m = line.match(BULLET))) {
      flush();
      let text = m[2];
      let mark = '•';
      const t = text.match(TASK);
      if (t) {
        mark = t[1] === ' ' ? '☐' : '☑';
        text = text.slice(t[0].length);
      }
      out.push({k: 'li', depth: Math.floor(m[1].length / 2), mark, text});
    } else if ((m = line.match(NUMBERED))) {
      flush();
      out.push({k: 'li', depth: Math.floor(m[1].length / 2), mark: m[2] + '.', text: m[3]});
    } else if (line.trimStart().startsWith('>')) {
      flush();
      out.push({k: 'quote', text: line.trimStart().replace(/^>\s?/, '')});
    } else if (line.trim().startsWith('|')) {
      flush();
      const rows: string[][] = [];
      for (; i < lines.length && lines[i].trim().startsWith('|'); i++) {
        const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
        if (!cells.every(c => /^:?-{2,}:?$/.test(c))) rows.push(cells);
      }
      i--;
      out.push({k: 'table', rows});
    } else {
      para.push(line.trim());
    }
  }
  flush();
  return out;
}

/** **bold**, *italic* / _italic_ and `code` inside a line. */
function inline(text: string, size: number, key = 'i'): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
  let at = 0;
  let n = 0;
  for (const m of text.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > at) nodes.push(text.slice(at, idx));
    const tok = m[0];
    const k = `${key}${n++}`;
    if (tok.startsWith('**') || tok.startsWith('__')) nodes.push(<Text key={k} style={s.bold}>{tok.slice(2, -2)}</Text>);
    else if (tok.startsWith('`')) nodes.push(<Text key={k} style={[s.mono, {fontSize: size * 0.9}]}>{tok.slice(1, -1)}</Text>);
    else nodes.push(<Text key={k} style={s.italic}>{tok.slice(1, -1)}</Text>);
    at = idx + tok.length;
  }
  if (at < text.length) nodes.push(text.slice(at));
  return nodes;
}

export function Markdown({text, size}: {text: string; size: number}) {
  const blocks = parse(text);
  const body = {fontSize: size, lineHeight: Math.round(size * 1.42), color: '#000'};
  return (
    <View>
      {blocks.map((b, i) => {
        switch (b.k) {
          case 'h':
            return (
              <Lines key={i} style={[body, s.bold, {fontSize: size * (b.level === 1 ? 1.3 : b.level === 2 ? 1.18 : 1.06), lineHeight: undefined, marginTop: i ? size * 0.7 : 0, marginBottom: size * 0.25}]}>
                {inline(b.text, size)}
              </Lines>
            );
          case 'li':
            return (
              <View key={i} style={[s.row, {marginLeft: b.depth * size * 1.2, marginTop: size * 0.18}]}>
                <Text style={[body, {minWidth: size * 1.4}]}>{b.mark}</Text>
                <View style={ui.grow}>
                  <Lines style={body}>{inline(b.text, size)}</Lines>
                </View>
              </View>
            );
          case 'quote':
            return (
              <View key={i} style={[s.quote, {marginTop: size * 0.3}]}>
                <Lines style={[body, s.italic]}>{inline(b.text, size)}</Lines>
              </View>
            );
          case 'code':
            return (
              <View key={i} style={[s.code, {marginTop: size * 0.4}]}>
                <Lines style={[s.mono, {fontSize: size * 0.85, lineHeight: Math.round(size * 1.25), color: '#000'}]}>{b.text}</Lines>
              </View>
            );
          case 'rule':
            return <View key={i} style={[s.rule, {marginVertical: size * 0.6}]} />;
          case 'table':
            return (
              <View key={i} style={[s.table, {marginTop: size * 0.4}]}>
                {b.rows.map((r, ri) => (
                  <View key={ri} style={[s.row, ri ? s.tableLine : null]}>
                    {r.map((c, ci) => (
                      <View key={ci} style={s.cell}>
                        <Lines style={[body, ri === 0 ? s.bold : null, {fontSize: size * 0.92}]}>{inline(c, size)}</Lines>
                      </View>
                    ))}
                  </View>
                ))}
              </View>
            );
          default:
            return (
              <Lines key={i} style={[body, {marginTop: i ? size * 0.55 : 0}]}>
                {inline(b.text, size)}
              </Lines>
            );
        }
      })}
    </View>
  );
}

/** The answer as plain text, for copying or writing onto the page. */
export function plain(md: string): string {
  return parse(md)
    .map(b => {
      const strip = (t: string) => t.replace(/\*\*|__|`/g, '').replace(/(^|\W)[*_]([^*_]+)[*_](?=\W|$)/g, '$1$2');
      switch (b.k) {
        case 'h':
          return strip(b.text);
        case 'li':
          return '  '.repeat(b.depth) + b.mark + ' ' + strip(b.text);
        case 'quote':
          return '“' + strip(b.text) + '”';
        case 'code':
          return b.text;
        case 'rule':
          return '';
        case 'table':
          return b.rows.map(r => r.map(strip).join(' · ')).join('\n');
        default:
          return strip(b.text);
      }
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const s = StyleSheet.create({
  bold: {fontWeight: 'bold'},
  italic: {fontStyle: 'italic'},
  mono: {fontFamily: 'monospace'},
  row: {flexDirection: 'row'},
  quote: {borderLeftWidth: 4, borderLeftColor: '#000', paddingLeft: 12},
  code: {borderWidth: 1, borderColor: '#000', borderRadius: 6, padding: 10},
  rule: {height: 2, backgroundColor: '#000'},
  table: {borderWidth: 1, borderColor: '#000', borderRadius: 6},
  tableLine: {borderTopWidth: 1, borderTopColor: '#000'},
  cell: {flex: 1, minWidth: 0, paddingHorizontal: 8, paddingVertical: 5},
});

/** The AI marks a translation it writes as <translation>…</translation>: the marks are never shown. */
export function unmarked(text: string): string {
  return text.replace(/[ \t]*<\/?translation>[ \t]*\n?/g, '');
}

/** Just the translation(s) the AI marked in an answer, or '' when it marked none. */
export function translationIn(text: string): string {
  const found: string[] = [];
  for (const m of text.matchAll(/<translation>([\s\S]*?)<\/translation>/g)) if (m[1].trim()) found.push(m[1].trim());
  return found.join('\n\n');
}
