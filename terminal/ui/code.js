// Code-Ansicht: CodeMirror mit eigenen Farben. Lange Bild-Daten im Code werden als kurzes Kärtchen gezeigt.
import { EditorState, Compartment } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, Decoration, MatchDecorator, ViewPlugin, WidgetType } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, syntaxHighlighting, bracketMatching, indentOnInput } from '@codemirror/language';
import { searchKeymap, search, highlightSelectionMatches } from '@codemirror/search';
import { unifiedMergeView } from '@codemirror/merge';
import { javascript } from '@codemirror/lang-javascript';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { json } from '@codemirror/lang-json';
import { tags as t } from '@lezer/highlight';

const farben = syntaxHighlighting(HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.controlKeyword, t.moduleKeyword], color: '#ffffff', fontWeight: '500' },
  { tag: [t.string, t.special(t.string), t.attributeValue], color: '#a8e6c1' },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit, t.color], color: '#ffb68a' },
  { tag: [t.comment, t.meta], color: '#9a9dab', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: '#d3c2ff' },
  { tag: [t.tagName, t.angleBracket], color: '#ECEDF1' }, { tag: [t.attributeName, t.className], color: '#e2b8d8' },
  { tag: [t.propertyName], color: '#dfe3ee' }, { tag: [t.regexp], color: '#ff9db0' }, { tag: [t.operator, t.punctuation, t.bracket], color: '#bcbfc9' },
]));

const thema = EditorView.theme({
  '&': { color: '#eceef4', backgroundColor: 'transparent', fontSize: '12.5px' },
  '.cm-scroller': { fontFamily: '"JetBrains Mono",monospace', lineHeight: '1.6', fontVariantLigatures: 'none' },
  '.cm-content': { caretColor: '#ECEDF1', padding: '8px 0' },
  '.cm-cursor': { borderLeftColor: '#ECEDF1', borderLeftWidth: '2px' },
  '&.cm-focused': { outline: 'none' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'rgba(236,237,241,.2)' },
  '.cm-gutters': { backgroundColor: 'transparent', color: '#8d909b', border: 'none', paddingLeft: '6px' },
  '.cm-activeLine': { backgroundColor: 'rgba(205,208,218,.07)' }, '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#ECEDF1' },
  '.cm-matchingBracket': { backgroundColor: 'rgba(236,237,241,.22)', outline: 'none' },
  '.cm-searchMatch': { backgroundColor: 'rgba(236,237,241,.25)' }, '.cm-selectionMatch': { backgroundColor: 'rgba(205,208,218,.18)' },
  '.cm-changedLine': { backgroundColor: 'rgba(107,227,164,.09) !important' }, '.cm-changedText': { background: 'rgba(107,227,164,.26) !important', borderRadius: '2px' },
  '.cm-deletedChunk': { backgroundColor: 'rgba(255,107,107,.1)' }, '.cm-deletedChunk .cm-deletedText': { background: 'rgba(255,107,107,.3)' },
  '.cm-changeGutter': { width: '3px', paddingLeft: '0' }, '.cm-changedLineGutter': { background: '#6be3a4' }, '.cm-deletedLineGutter': { background: '#ff6b6b' },
  '.cm-collapsedLines': { background: 'rgba(205,208,218,.08)', color: '#bcbfc9', padding: '4px 12px' },
  '.cm-panels': { backgroundColor: '#141418', color: '#fff', borderColor: 'rgba(205,208,218,.25)' },
  '.cm-textfield': { background: '#0b0b0e', border: '1px solid rgba(205,208,218,.35)', borderRadius: '6px', color: '#fff' }, '.cm-button': { background: '#26272d', border: '0', borderRadius: '6px', color: '#fff' },
}, { dark: true });

const DEUTSCH = EditorState.phrases.of({ Find: 'Suchen', Replace: 'Ersetzen', next: 'weiter', previous: 'zurück', all: 'alle', 'match case': 'Groß/klein', regexp: 'Muster', 'by word': 'ganzes Wort', replace: 'ersetzen', 'replace all': 'alle ersetzen', close: 'schließen', '$ unchanged lines': '$ Zeilen ohne Änderung' });
const sprache = (d) => /\.html$/.test(d) ? html() : /\.css$/.test(d) ? css() : /\.json$/.test(d) ? json() : /\.js$/.test(d) ? javascript() : [];

/** Bild-Daten aus dem Text nehmen: { text, packen(text), zurueck(text) } */
export function verpacken(text) {
  const teile = [], karte = (m) => { let i = teile.indexOf(m); if (i < 0) i = teile.push(m) - 1; return '⟦Daten ' + (i + 1) + ' · ' + Math.max(1, Math.round(m.length * .75 / 1024)) + ' KB⟧'; };
  const packen = (s) => s.replace(/[A-Za-z0-9+/]{300,}={0,2}/g, karte);
  return { text: packen(text), packen, zurueck: (s) => s.replace(/⟦Daten (\d+) · \d+ KB⟧/g, (m, n) => teile[n - 1] ?? m) };
}

class Karte extends WidgetType {
  constructor(s) { super(); this.s = s; }
  eq(o) { return o.s === this.s; }
  toDOM() { const e = document.createElement('span'); e.className = 'daten'; e.textContent = this.s.slice(1, -1); e.title = 'Eingebettetes Bild oder Schrift. Bleibt beim Übertragen unverändert.'; return e; }
}
const kaertchen = (() => {
  const m = new MatchDecorator({ regexp: /⟦Daten \d+ · \d+ KB⟧/g, decoration: (x) => Decoration.replace({ widget: new Karte(x[0]) }) });
  return ViewPlugin.fromClass(class { constructor(v) { this.d = m.createDeco(v); } update(u) { this.d = m.updateDeco(u, this.d); } },
    { decorations: (p) => p.d, provide: (p) => EditorView.atomicRanges.of((v) => (v.plugin(p) || { d: Decoration.none }).d) });
})();

const grund = (datei, start) => [lineNumbers({ formatNumber: (n) => String(n + start) }), drawSelection(), EditorView.lineWrapping, sprache(datei), farben, thema, DEUTSCH, kaertchen, highlightSelectionMatches(), search({ top: true })];

/** Bearbeitbare Codestelle. Unterschiede zum Stand im Hauptprogramm erscheinen gleich beim Tippen. */
export function editor(eltern, { datei, start, text, entwurf, nurLesen, geaendert }) {
  const p = verpacken(text), unterschied = new Compartment();
  const merge = () => unifiedMergeView({ original: p.text, mergeControls: false, highlightChanges: true, gutter: true, syntaxHighlightDeletions: true });
  let mitDiff = entwurf !== undefined && entwurf !== text;
  const v = new EditorView({
    parent: eltern,
    state: EditorState.create({
      doc: mitDiff ? p.packen(entwurf) : p.text,
      extensions: [grund(datei, start), history(), bracketMatching(), indentOnInput(), highlightActiveLine(), highlightActiveLineGutter(), keymap.of([...searchKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        EditorState.readOnly.of(!!nurLesen), EditorView.editable.of(!nurLesen), unterschied.of(mitDiff ? merge() : []),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged) return;
          const jetzt = u.state.doc.toString(), anders = jetzt !== p.text;
          if (anders && !mitDiff) { mitDiff = true; setTimeout(() => v.dispatch({ effects: unterschied.reconfigure(merge()) })); }
          geaendert(anders ? p.zurueck(jetzt) : null);
        })],
    }),
  });
  return { view: v, zuruecksetzen() { v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: p.text } }); }, weg() { v.destroy(); } };
}
/** Alt gegen neu, nur zum Ansehen. */
export function vergleich(eltern, { datei, alt, neu }) {
  const p = verpacken(alt);
  const v = new EditorView({ parent: eltern, state: EditorState.create({ doc: p.packen(neu), extensions: [grund(datei, 0).slice(1), EditorState.readOnly.of(true), EditorView.editable.of(false),
    unifiedMergeView({ original: p.text, mergeControls: false, gutter: true, collapseUnchanged: { margin: 2, minSize: 5 } })] }) });
  return { weg() { v.destroy(); } };
}
