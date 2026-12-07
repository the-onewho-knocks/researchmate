import { useEffect, useRef, useState } from "react";
import { StreamLanguage } from "@codemirror/language";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import { EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { basicSetup } from "codemirror";
import type { FixLocation } from "../lib/draftFixes";

const setFixMarks = StateEffect.define<DecorationSet>();
const fixMarks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    const replacement = transaction.effects.find((effect) => effect.is(setFixMarks));
    return replacement?.value ?? marks.map(transaction.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

function showFixes(view: EditorView, marks: Map<string, FixLocation>, activeId?: string) {
  const ranges = Array.from(marks, ([id, location]) => Decoration.mark({
    class: id === activeId ? "source-fix active" : "source-fix",
  }).range(location.from, location.to));
  view.dispatch({ effects: setFixMarks.of(Decoration.set(ranges, true)) });
}

const editorTheme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "var(--card)" },
  ".cm-scroller": { fontFamily: "ui-monospace, monospace", lineHeight: "1.6" },
  ".cm-content": { padding: "12px 0" },
  ".cm-line": { paddingLeft: "10px", paddingRight: "16px" },
  ".cm-gutters": { backgroundColor: "var(--bg)", color: "var(--muted)", borderRight: "1px solid var(--line)" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "var(--bg)" },
});

interface Props {
  format: "tex" | "md";
  source: string;
  marks: Map<string, FixLocation>;
  jump: { id: string } | null;
  onChange: (source: string) => void;
}

export default function SourceEditor({ format, source, marks, jump, onChange }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const initial = useRef(source);
  const view = useRef<EditorView | null>(null);
  const annotations = useRef({ marks, jump });
  const lastJump = useRef<typeof jump>(null);
  const change = useRef(onChange);
  const [error, setError] = useState("");

  useEffect(() => { change.current = onChange; }, [onChange]);

  useEffect(() => {
    annotations.current = { marks, jump };
    if (!view.current) return;
    const current = view.current;
    showFixes(current, marks, jump?.id);
    if (jump && jump !== lastJump.current) {
      const range = marks.get(jump.id);
      if (range) {
        current.focus();
        current.dispatch({
          selection: { anchor: range.from, head: range.to },
          effects: EditorView.scrollIntoView(range.from, { y: "center" }),
        });
      }
    }
    lastJump.current = jump;
  }, [marks, jump]);

  useEffect(() => {
    let cancelled = false;
    let editor: EditorView | undefined;
    async function mount() {
      const language = format === "tex"
        ? StreamLanguage.define(stex)
        : (await import("@codemirror/lang-markdown")).markdown();
      if (cancelled || !container.current) return;

      const label = format === "tex" ? "LaTeX source" : "Markdown source";
      editor = new EditorView({
        parent: container.current,
        state: EditorState.create({
          doc: initial.current,
          extensions: [
            basicSetup,
            editorTheme,
            fixMarks,
            language,
            EditorView.lineWrapping,
            EditorView.contentAttributes.of({ "aria-label": label, spellcheck: "false" }),
            EditorView.updateListener.of((update) => {
              if (update.docChanged) change.current(update.state.doc.toString());
            }),
          ],
        }),
      });
      view.current = editor;
      showFixes(editor, annotations.current.marks, annotations.current.jump?.id);
    }
    mount().catch(() => {
      if (!cancelled) setError("The source editor could not be loaded. Return and reopen the draft to retry.");
    });
    return () => {
      cancelled = true;
      view.current = null;
      editor?.destroy();
    };
  }, [format]);

  return error
    ? <p className="workspace-error" role="alert">{error}</p>
    : <div className="source-editor" ref={container} />;
}
