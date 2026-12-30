import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import {
  EditorView,
  Decoration,
  keymap,
  highlightActiveLine,
  lineNumbers,
  highlightWhitespace,
  highlightTrailingWhitespace,
  drawSelection,
  dropCursor,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { EditorState, Compartment, StateEffect, StateField, type Range } from '@codemirror/state';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentLess,
  indentMore,
  indentWithTab,
} from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { oneDark } from '@codemirror/theme-one-dark';
import type { OutlineItem, SelectionSyncInfo, TextDelta } from '../types';

export type FormatCommand =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'bullet'
  | 'ordered'
  | 'task'
  | 'indent'
  | 'outdent'
  | 'bold'
  | 'italic'
  | 'strike'
  | 'code'
  | 'codeblock'
  | 'quote'
  | 'hr'
  | 'pagebreak';

export interface CodeMirrorEditorHandle {
  setContent: (text: string) => void;
  getContent: () => string;
  getCursorLine: () => number;
  getSelectionText: () => string;
  insertText: (text: string) => void;
  applyFormat: (cmd: FormatCommand) => void;
  highlightFromPreview: (info: SelectionSyncInfo | null) => void;
  highlightOutlineSection: (item: OutlineItem | null, scroll?: boolean) => void;
  scrollToLine: (line0: number) => void;
  focus: () => void;
}

interface Props {
  initialText: string;
  docKey: string;
  dark: boolean;
  showWhitespace: boolean;
  activeOutline?: OutlineItem | null;
  onChange: (fullText: string, deltas: TextDelta[]) => void;
  onCursorLine: (line0: number) => void;
  onScrollLine: (line0: number) => void;
  onSelectionSync: (info: SelectionSyncInfo | null) => void;
  onSaveShortcut: () => void;
  onOpenLinkShortcut: () => void;
  onPasteImage: (file: File) => void;
}

const themeComp = new Compartment();
const wsComp = new Compartment();

interface SyncDecorSpec {
  lines: Array<number>;
  marks: Array<{ from: number; to: number }>;
}

const setPreviewSyncEffect = StateEffect.define<SyncDecorSpec | null>();

const syncLineDeco = Decoration.line({ class: 'cm-ypmd-sync-line' });
const syncMarkDeco = Decoration.mark({ class: 'cm-ypmd-sync-highlight' });

const setOutlineSectionEffect = StateEffect.define<{ headingLine1: number; endLine1: number } | null>();

const outlineHeadingDeco = Decoration.line({ class: 'cm-ypmd-outline-heading' });
const outlineSectionDeco = Decoration.line({ class: 'cm-ypmd-outline-section' });

const outlineHighlightField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decos, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setOutlineSectionEffect)) {
        if (!eff.value) return Decoration.none;
        const { headingLine1, endLine1 } = eff.value;
        const ranges: Range<Decoration>[] = [];
        const total = tr.state.doc.lines;
        const start = Math.max(1, Math.min(total, headingLine1));
        const end = Math.max(start, Math.min(total, endLine1));
        ranges.push(outlineHeadingDeco.range(tr.state.doc.line(start).from));
        for (let ln = start + 1; ln <= end; ln++) {
          ranges.push(outlineSectionDeco.range(tr.state.doc.line(ln).from));
        }
        return Decoration.set(ranges, true);
      }
    }
    if (tr.docChanged) {
      return decos.map(tr.changes);
    }
    return decos;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function computeOutlineRange(
  doc: EditorState['doc'],
  item: OutlineItem
): { headingLine1: number; endLine1: number } {
  const total = doc.lines;
  const start = Math.max(1, Math.min(total, item.line + 1));
  let end = total;
  let fence: string | null = null;
  for (let ln = start + 1; ln <= total; ln++) {
    const t = doc.line(ln).text.trimStart();
    if (t.startsWith('```')) {
      fence = fence === '```' ? null : fence === null ? '```' : fence;
      continue;
    }
    if (t.startsWith('~~~')) {
      fence = fence === '~~~' ? null : fence === null ? '~~~' : fence;
      continue;
    }
    if (fence) continue;
    const m = t.match(/^(#{1,6})\s+/);
    if (m && m[1].length <= item.level) {
      end = ln - 1;
      break;
    }
  }
  return { headingLine1: start, endLine1: Math.max(start, end) };
}

const previewSyncField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decos, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setPreviewSyncEffect)) {
        if (!eff.value) return Decoration.none;
        const ranges: Range<Decoration>[] = [];
        for (const line1 of eff.value.lines) {
          if (line1 >= 1 && line1 <= tr.state.doc.lines) {
            const l = tr.state.doc.line(line1);
            ranges.push(syncLineDeco.range(l.from));
          }
        }
        for (const m of eff.value.marks) {
          if (m.from < m.to && m.from >= 0 && m.to <= tr.state.doc.length) {
            ranges.push(syncMarkDeco.range(m.from, m.to));
          }
        }
        return Decoration.set(ranges, true);
      }
    }
    if (tr.docChanged) {
      return decos.map(tr.changes);
    }
    return decos;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function toggleInlineWrap(view: EditorView, marker: string) {
  const sel = view.state.selection.main;
  const mlen = marker.length;
  const doc = view.state.doc;

  if (sel.from === sel.to) {
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: `${marker}${marker}` },
      selection: { anchor: sel.from + mlen },
    });
    view.focus();
    return;
  }

  const selected = doc.sliceString(sel.from, sel.to);
  // Already wrapped inside selection
  if (selected.startsWith(marker) && selected.endsWith(marker) && selected.length >= mlen * 2) {
    const inner = selected.slice(mlen, selected.length - mlen);
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: inner },
      selection: { anchor: sel.from, head: sel.from + inner.length },
    });
    view.focus();
    return;
  }

  // Already wrapped right outside selection
  const before = sel.from >= mlen ? doc.sliceString(sel.from - mlen, sel.from) : '';
  const after = sel.to + mlen <= doc.length ? doc.sliceString(sel.to, sel.to + mlen) : '';
  if (before === marker && after === marker) {
    view.dispatch({
      changes: [
        { from: sel.to, to: sel.to + mlen, insert: '' },
        { from: sel.from - mlen, to: sel.from, insert: '' },
      ],
      selection: { anchor: sel.from - mlen, head: sel.to - mlen },
    });
    view.focus();
    return;
  }

  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert: `${marker}${selected}${marker}` },
    selection: { anchor: sel.from + mlen, head: sel.to + mlen },
  });
  view.focus();
}

function toggleHeading(view: EditorView, level: number) {
  const doc = view.state.doc;
  const sel = view.state.selection.main;
  const startLine = doc.lineAt(sel.from).number;
  const endLine = doc.lineAt(sel.to).number;
  const targetPrefix = `${'#'.repeat(level)} `;
  const changes: Array<{ from: number; to: number; insert: string }> = [];

  for (let ln = startLine; ln <= endLine; ln++) {
    const line = doc.line(ln);
    const match = line.text.match(/^(#{1,6})\s+/);
    if (match) {
      if (match[1].length === level) {
        changes.push({ from: line.from, to: line.from + match[0].length, insert: '' });
      } else {
        changes.push({ from: line.from, to: line.from + match[0].length, insert: targetPrefix });
      }
    } else {
      changes.push({ from: line.from, to: line.from, insert: targetPrefix });
    }
  }
  view.dispatch({ changes });
  view.focus();
}

function toggleLinePrefix(view: EditorView, kind: 'bullet' | 'ordered' | 'task' | 'quote') {
  const doc = view.state.doc;
  const sel = view.state.selection.main;
  const startLine = doc.lineAt(sel.from).number;
  const endLine = doc.lineAt(sel.to).number;
  const changes: Array<{ from: number; to: number; insert: string }> = [];

  const allHave = (() => {
    for (let ln = startLine; ln <= endLine; ln++) {
      const t = doc.line(ln).text;
      if (!t.trim()) continue;
      if (kind === 'bullet' && !/^\s*[-*+]\s+(?!\[[ xX]\])/.test(t)) return false;
      if (kind === 'ordered' && !/^\s*\d+\.\s+/.test(t)) return false;
      if (kind === 'task' && !/^\s*[-*+]\s+\[[ xX]\]\s+/.test(t)) return false;
      if (kind === 'quote' && !/^\s*>\s?/.test(t)) return false;
    }
    return true;
  })();

  let num = 1;
  for (let ln = startLine; ln <= endLine; ln++) {
    const line = doc.line(ln);
    const t = line.text;
    if (allHave) {
      let m: RegExpMatchArray | null = null;
      if (kind === 'bullet') m = t.match(/^(\s*)[-*+]\s+/);
      else if (kind === 'ordered') m = t.match(/^(\s*)\d+\.\s+/);
      else if (kind === 'task') m = t.match(/^(\s*)[-*+]\s+\[[ xX]\]\s+/);
      else if (kind === 'quote') m = t.match(/^(\s*)>\s?/);
      if (m) {
        changes.push({ from: line.from + m[1].length, to: line.from + m[0].length, insert: '' });
      }
    } else {
      const lead = t.match(/^\s*/)?.[0].length ?? 0;
      const prefix =
        kind === 'bullet'
          ? '- '
          : kind === 'ordered'
            ? `${num++}. `
            : kind === 'task'
              ? '- [ ] '
              : '> ';
      changes.push({ from: line.from + lead, to: line.from + lead, insert: prefix });
    }
  }
  view.dispatch({ changes });
  view.focus();
}

function insertCodeBlock(view: EditorView) {
  const sel = view.state.selection.main;
  const selected = view.state.doc.sliceString(sel.from, sel.to);
  if (selected) {
    const wrapped = `\`\`\`\n${selected}\n\`\`\``;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: wrapped },
      selection: { anchor: sel.from + 4, head: sel.from + 4 + selected.length },
    });
  } else {
    const snippet = '```\n\n```';
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: snippet },
      selection: { anchor: sel.from + 4 },
    });
  }
  view.focus();
}

function insertBlockSnippet(view: EditorView, snippet: string) {
  const sel = view.state.selection.main;
  const line = view.state.doc.lineAt(sel.from);
  const needsLeadingNl = line.text.trim().length > 0;
  const text = `${needsLeadingNl ? '\n\n' : ''}${snippet}\n`;
  view.dispatch({
    changes: { from: sel.to, to: sel.to, insert: text },
    selection: { anchor: sel.to + text.length },
  });
  view.focus();
}

function executeFormat(view: EditorView, cmd: FormatCommand) {
  switch (cmd) {
    case 'h1':
      toggleHeading(view, 1);
      break;
    case 'h2':
      toggleHeading(view, 2);
      break;
    case 'h3':
      toggleHeading(view, 3);
      break;
    case 'h4':
      toggleHeading(view, 4);
      break;
    case 'bullet':
      toggleLinePrefix(view, 'bullet');
      break;
    case 'ordered':
      toggleLinePrefix(view, 'ordered');
      break;
    case 'task':
      toggleLinePrefix(view, 'task');
      break;
    case 'quote':
      toggleLinePrefix(view, 'quote');
      break;
    case 'indent':
      indentMore(view);
      view.focus();
      break;
    case 'outdent':
      indentLess(view);
      view.focus();
      break;
    case 'bold':
      toggleInlineWrap(view, '**');
      break;
    case 'italic':
      toggleInlineWrap(view, '*');
      break;
    case 'strike':
      toggleInlineWrap(view, '~~');
      break;
    case 'code':
      toggleInlineWrap(view, '`');
      break;
    case 'codeblock':
      insertCodeBlock(view);
      break;
    case 'hr':
      insertBlockSnippet(view, '---');
      break;
    case 'pagebreak':
      insertBlockSnippet(view, '<!-- pagebreak -->');
      break;
  }
}

/** Find a preview-selected snippet inside the Markdown doc window `[startLine..endLine]`. */
function findMatchInDoc(
  doc: EditorState['doc'],
  info: SelectionSyncInfo
): SyncDecorSpec | null {
  const needle = info.text.trim();
  if (!needle) return null;

  const totalLines = doc.lines;
  const fromLine1 = Math.max(1, Math.min(totalLines, info.startLine + 1));
  const toLine1 = Math.max(fromLine1, Math.min(totalLines, info.endLine + 1));

  // Search slightly wider than the reported data-line block (handles lists/tables/multi-line blocks)
  const searchFromLine = Math.max(1, fromLine1 - 1);
  const searchToLine = Math.min(totalLines, toLine1 + 10);
  const searchFrom = doc.line(searchFromLine).from;
  const searchTo = doc.line(searchToLine).to;
  const slice = doc.sliceString(searchFrom, searchTo);

  const lines: number[] = [];
  for (let ln = fromLine1; ln <= toLine1; ln++) {
    lines.push(ln);
  }

  // 1) Exact match respecting occurrence index
  const matches: Array<{ from: number; to: number }> = [];
  let pos = 0;
  while (pos <= slice.length) {
    const idx = slice.indexOf(needle, pos);
    if (idx === -1) break;
    matches.push({ from: searchFrom + idx, to: searchFrom + idx + needle.length });
    pos = idx + Math.max(1, needle.length);
  }

  if (matches.length > 0) {
    const pick = matches[Math.min(info.occurrenceIndex, matches.length - 1)];
    const startLn = doc.lineAt(pick.from).number;
    const endLn = doc.lineAt(pick.to).number;
    const exactLines: number[] = [];
    for (let ln = startLn; ln <= endLn; ln++) exactLines.push(ln);
    return { lines: exactLines, marks: [pick] };
  }

  // 2) Flexible match allowing inline Markdown markers (**, *, ~~, `) or whitespace differences
  const firstLine = needle.split(/\r?\n/)[0]?.trim() ?? '';
  if (firstLine.length >= 2) {
    try {
      const escaped = firstLine
        .slice(0, 80)
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\s+/g, '[\\s*_~`]+');
      const re = new RegExp(escaped, 'g');
      const flexMatches: Array<{ from: number; to: number }> = [];
      let m: RegExpExecArray | null;
      while ((m = re.exec(slice)) !== null) {
        flexMatches.push({
          from: searchFrom + m.index,
          to: searchFrom + m.index + m[0].length,
        });
        if (flexMatches.length >= 20) break;
      }
      if (flexMatches.length > 0) {
        const pick = flexMatches[Math.min(info.occurrenceIndex, flexMatches.length - 1)];
        const startLn = doc.lineAt(pick.from).number;
        const endLn = doc.lineAt(pick.to).number;
        const exactLines: number[] = [];
        for (let ln = startLn; ln <= endLn; ln++) exactLines.push(ln);
        return { lines: exactLines, marks: [pick] };
      }
    } catch {
      // fall back to line highlight only
    }
  }

  // 3) Fall back to highlighting the enclosing Markdown line(s)
  return { lines, marks: [] };
}

function countOccurrencesBefore(haystack: string, needle: string, endPos: number): number {
  if (!needle) return 0;
  let count = 0;
  let pos = 0;
  while (pos < endPos) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1 || idx >= endPos) break;
    count++;
    pos = idx + 1;
  }
  return count;
}

export const CodeMirrorEditor = forwardRef<CodeMirrorEditorHandle, Props>(
  function CodeMirrorEditor(
    {
      initialText,
      docKey,
      dark,
      showWhitespace,
      activeOutline,
      onChange,
      onCursorLine,
      onScrollLine,
      onSelectionSync,
      onSaveShortcut,
      onOpenLinkShortcut,
      onPasteImage,
    },
    ref
  ) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const suppressChangeRef = useRef(false);
    const isComposingRef = useRef(false);
    const ignoreScrollUntilRef = useRef(0);
    const pendingDeltasRef = useRef<TextDelta[]>([]);
    const lastSelectionKeyRef = useRef('');

    const callbacksRef = useRef({
      onChange,
      onCursorLine,
      onScrollLine,
      onSelectionSync,
      onSaveShortcut,
      onOpenLinkShortcut,
      onPasteImage,
    });
    callbacksRef.current = {
      onChange,
      onCursorLine,
      onScrollLine,
      onSelectionSync,
      onSaveShortcut,
      onOpenLinkShortcut,
      onPasteImage,
    };

    useImperativeHandle(ref, () => ({
      setContent(text: string) {
        const view = viewRef.current;
        if (!view) return;
        const cur = view.state.doc.toString();
        if (cur === text) return;
        suppressChangeRef.current = true;
        view.dispatch({
          changes: { from: 0, to: cur.length, insert: text },
        });
        suppressChangeRef.current = false;
      },
      getContent() {
        return viewRef.current?.state.doc.toString() ?? '';
      },
      getCursorLine() {
        const view = viewRef.current;
        if (!view) return 0;
        const head = view.state.selection.main.head;
        return view.state.doc.lineAt(head).number - 1;
      },
      getSelectionText() {
        const view = viewRef.current;
        if (!view) return '';
        const sel = view.state.selection.main;
        return sel.from < sel.to ? view.state.doc.sliceString(sel.from, sel.to) : '';
      },
      insertText(text: string) {
        const view = viewRef.current;
        if (!view) return;
        const sel = view.state.selection.main;
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: text },
          selection: { anchor: sel.from + text.length },
        });
        view.focus();
      },
      applyFormat(cmd: FormatCommand) {
        const view = viewRef.current;
        if (!view) return;
        executeFormat(view, cmd);
      },
      highlightFromPreview(info: SelectionSyncInfo | null) {
        const view = viewRef.current;
        if (!view) return;
        if (!info || !info.text.trim()) {
          view.dispatch({ effects: setPreviewSyncEffect.of(null) });
          return;
        }
        const spec = findMatchInDoc(view.state.doc, info);
        view.dispatch({ effects: setPreviewSyncEffect.of(spec) });
        if (spec) {
          const targetPos =
            spec.marks[0]?.from ??
            (spec.lines[0]
              ? view.state.doc.line(Math.min(view.state.doc.lines, spec.lines[0])).from
              : null);
          if (targetPos !== null) {
            const coords = view.coordsAtPos(targetPos);
            const rect = view.scrollDOM.getBoundingClientRect();
            const visible =
              coords !== null && coords.top >= rect.top + 16 && coords.bottom <= rect.bottom - 16;
            if (!visible) {
              ignoreScrollUntilRef.current = performance.now() + 240;
              view.dispatch({
                effects: EditorView.scrollIntoView(targetPos, { y: 'center' }),
              });
            }
          }
        }
      },
      highlightOutlineSection(item: OutlineItem | null, scroll = true) {
        const view = viewRef.current;
        if (!view) return;
        if (!item) {
          view.dispatch({ effects: setOutlineSectionEffect.of(null) });
          return;
        }
        const range = computeOutlineRange(view.state.doc, item);
        view.dispatch({ effects: setOutlineSectionEffect.of(range) });
        if (scroll) {
          const lineInfo = view.state.doc.line(range.headingLine1);
          ignoreScrollUntilRef.current = performance.now() + 550;
          view.dispatch({
            effects: EditorView.scrollIntoView(lineInfo.from, { y: 'start', yMargin: 28 }),
          });
        }
      },
      scrollToLine(line0: number) {
        const view = viewRef.current;
        if (!view) return;
        const target = Math.max(1, Math.min(view.state.doc.lines, line0 + 1));
        const info = view.state.doc.line(target);
        ignoreScrollUntilRef.current = performance.now() + 180;
        view.dispatch({
          effects: EditorView.scrollIntoView(info.from, { y: 'start', yMargin: 24 }),
        });
      },
      focus() {
        viewRef.current?.focus();
      },
    }));

    useEffect(() => {
      if (!hostRef.current) return;

      const lightSyntax = syntaxHighlighting(defaultHighlightStyle, { fallback: true });

      const state = EditorState.create({
        doc: initialText,
        extensions: [
          lineNumbers(),
          highlightActiveLine(),
          drawSelection(),
          dropCursor(),
          history(),
          highlightSelectionMatches(),
          outlineHighlightField,
          previewSyncField,
          EditorView.lineWrapping,
          markdown({ base: markdownLanguage, codeLanguages: languages }),
          themeComp.of(dark ? oneDark : lightSyntax),
          wsComp.of(
            showWhitespace ? [highlightWhitespace(), highlightTrailingWhitespace()] : []
          ),
          keymap.of([
            {
              key: 'Mod-s',
              run: () => {
                callbacksRef.current.onSaveShortcut();
                return true;
              },
            },
            {
              key: 'Mod-k',
              run: () => {
                callbacksRef.current.onOpenLinkShortcut();
                return true;
              },
            },
            {
              key: 'Mod-b',
              run: (v) => {
                executeFormat(v, 'bold');
                return true;
              },
            },
            {
              key: 'Mod-i',
              run: (v) => {
                executeFormat(v, 'italic');
                return true;
              },
            },
            {
              key: 'Mod-1',
              run: (v) => {
                executeFormat(v, 'h1');
                return true;
              },
            },
            {
              key: 'Mod-2',
              run: (v) => {
                executeFormat(v, 'h2');
                return true;
              },
            },
            {
              key: 'Mod-3',
              run: (v) => {
                executeFormat(v, 'h3');
                return true;
              },
            },
            {
              key: 'Mod-4',
              run: (v) => {
                executeFormat(v, 'h4');
                return true;
              },
            },
            {
              key: 'Mod-5',
              run: (v) => {
                executeFormat(v, 'strike');
                return true;
              },
            },
            {
              key: 'Mod-]',
              run: (v) => {
                executeFormat(v, 'indent');
                return true;
              },
            },
            {
              key: 'Mod-[',
              run: (v) => {
                executeFormat(v, 'outdent');
                return true;
              },
            },
            indentWithTab,
            ...defaultKeymap,
            ...historyKeymap,
            ...searchKeymap,
          ]),
          EditorView.updateListener.of((update: ViewUpdate) => {
            if (update.selectionSet || update.docChanged) {
              const sel = update.state.selection.main;
              const startLineObj = update.state.doc.lineAt(sel.from);
              callbacksRef.current.onCursorLine(startLineObj.number - 1);

              // Only emit editor -> preview selection sync when the editor has focus or doc selection is non-empty
              if (sel.from < sel.to) {
                const selectedText = update.state.doc.sliceString(sel.from, sel.to);
                const endLineObj = update.state.doc.lineAt(sel.to);
                const occ = countOccurrencesBefore(
                  startLineObj.text,
                  selectedText.split(/\r?\n/)[0] ?? '',
                  sel.from - startLineObj.from
                );
                const key = `${startLineObj.number}:${endLineObj.number}:${occ}:${selectedText}`;
                if (key !== lastSelectionKeyRef.current) {
                  lastSelectionKeyRef.current = key;
                  callbacksRef.current.onSelectionSync({
                    text: selectedText,
                    startLine: startLineObj.number - 1,
                    endLine: endLineObj.number - 1,
                    occurrenceIndex: occ,
                  });
                }
              } else if (lastSelectionKeyRef.current !== '') {
                lastSelectionKeyRef.current = '';
                callbacksRef.current.onSelectionSync(null);
              }
            }
            if (update.docChanged && !suppressChangeRef.current) {
              const deltas: TextDelta[] = [];
              update.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
                deltas.push({
                  from: fromA,
                  to: toA,
                  insert: inserted.toString(),
                });
              });
              if (isComposingRef.current) {
                pendingDeltasRef.current.push(...deltas);
              } else {
                const combined = [...pendingDeltasRef.current, ...deltas];
                pendingDeltasRef.current = [];
                callbacksRef.current.onChange(update.state.doc.toString(), combined);
              }
            }
          }),
          EditorView.domEventHandlers({
            compositionstart: () => {
              isComposingRef.current = true;
              return false;
            },
            compositionend: (_ev, view) => {
              isComposingRef.current = false;
              if (pendingDeltasRef.current.length > 0) {
                const combined = pendingDeltasRef.current;
                pendingDeltasRef.current = [];
                callbacksRef.current.onChange(view.state.doc.toString(), combined);
              }
              return false;
            },
            paste: (ev) => {
              const items = ev.clipboardData?.items;
              if (!items) return false;
              for (const item of Array.from(items)) {
                if (item.kind === 'file' && item.type.startsWith('image/')) {
                  const file = item.getAsFile();
                  if (file) {
                    ev.preventDefault();
                    callbacksRef.current.onPasteImage(file);
                    return true;
                  }
                }
              }
              return false;
            },
            drop: (ev) => {
              const files = ev.dataTransfer?.files;
              if (!files || files.length === 0) return false;
              const img = Array.from(files).find((f) => f.type.startsWith('image/'));
              if (img) {
                ev.preventDefault();
                callbacksRef.current.onPasteImage(img);
                return true;
              }
              return false;
            },
            scroll: (_ev, view) => {
              if (performance.now() < ignoreScrollUntilRef.current) return false;
              const topBlock = view.lineBlockAtHeight(view.scrollDOM.scrollTop + 8);
              const lineNo = view.state.doc.lineAt(topBlock.from).number - 1;
              callbacksRef.current.onScrollLine(lineNo);
              return false;
            },
          }),
        ],
      });

      const view = new EditorView({ state, parent: hostRef.current });
      viewRef.current = view;

      return () => {
        view.destroy();
        viewRef.current = null;
      };
      // Recreate editor only when switching document key
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docKey]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const lightSyntax = syntaxHighlighting(defaultHighlightStyle, { fallback: true });
      view.dispatch({
        effects: themeComp.reconfigure(dark ? oneDark : lightSyntax),
      });
    }, [dark]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: wsComp.reconfigure(
          showWhitespace ? [highlightWhitespace(), highlightTrailingWhitespace()] : []
        ),
      });
    }, [showWhitespace]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      if (!activeOutline) {
        view.dispatch({ effects: setOutlineSectionEffect.of(null) });
        return;
      }
      const range = computeOutlineRange(view.state.doc, activeOutline);
      view.dispatch({ effects: setOutlineSectionEffect.of(range) });
    }, [activeOutline, docKey]);

    return <div ref={hostRef} className="h-full w-full overflow-hidden" />;
  }
);
