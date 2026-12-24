import { Prec, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type * as Y from "yjs";
import { isEditorInsertMode } from "@/lib/cm-editor-slash";
import { takeSketches } from "@/lib/cm-sketch-clipboard";
import { markdownDollarsToVimtex } from "@/lib/math-delimiters";
import { findMathAtCursor } from "@/lib/render-note";
import { notify } from "@/lib/toasts";
import { caretMoved, doneWriting, noteWritten } from "@/lib/writing-spot";

type Room = { ytext: Y.Text; undoManager: Y.UndoManager };

/** Tells the preview and the error strip where the writing happens. */
function writingSpot({ ytext }: Room): Extension {
  return ViewPlugin.fromClass(
    class {
      private fromPeer = false;
      private height = 0;
      private readonly resized = new ResizeObserver(() => this.keepCaretInView());
      private readonly before = (tr: Y.Transaction) => {
        this.fromPeer = !tr.local;
      };
      private readonly after = () => {
        this.fromPeer = false;
      };

      constructor(private readonly view: EditorView) {
        ytext.doc?.on("beforeTransaction", this.before);
        ytext.doc?.on("afterTransaction", this.after);
        this.resized.observe(view.scrollDOM);
      }

      update(update: ViewUpdate) {
        if (update.docChanged) this.onEdit(update);
        else if (update.selectionSet) doneWriting();
        if (update.selectionSet || (update.docChanged && !this.fromPeer)) {
          caretMoved();
        }
      }

      private onEdit(update: ViewUpdate) {
        const map = (pos: number) => update.changes.mapPos(pos, 1);
        if (!this.fromPeer) {
          noteWritten(update.state.selection.main.head, true, map);
          return;
        }
        let at = 0;
        update.changes.iterChanges((_fromA, _toA, _fromB, toB) => {
          at = toB;
        });
        noteWritten(at, false, map);
      }

      /** A phone's keyboard or the error strip took room from the editor. */
      private keepCaretInView() {
        const height = this.view.scrollDOM.clientHeight;
        const shrunk = height < this.height;
        this.height = height;
        if (!shrunk || !this.view.hasFocus) return;
        requestAnimationFrame(() => {
          if (!this.view.dom.isConnected) return;
          const { head } = this.view.state.selection.main;
          const caret = this.view.coordsAtPos(head);
          const pane = this.view.scrollDOM.getBoundingClientRect();
          // Someone reading further up keeps their place.
          if (!caret || caret.top < pane.top || caret.top > pane.bottom + 400) {
            return;
          }
          this.view.dispatch({ effects: EditorView.scrollIntoView(head) });
        });
      }

      destroy() {
        this.resized.disconnect();
        ytext.doc?.off("beforeTransaction", this.before);
        ytext.doc?.off("afterTransaction", this.after);
        doneWriting();
      }
    },
  );
}

/**
 * Pasted `$…$` becomes the note's own delimiters, as it does on import, and
 * pasted sketches bring their strokes.
 */
function pasteNote({ undoManager }: Room): Extension {
  return Prec.high(
    EditorView.domEventHandlers({
      paste(event, view) {
        if (view.state.readOnly) return false;
        const plain = event.clipboardData
          ?.getData("text/plain")
          .replace(/\r\n?/g, "\n");
        if (!plain) return false;
        const { text, line } = takeSketches(view, event.clipboardData, plain);
        const converted = markdownDollarsToVimtex(text);
        const { from } = view.state.selection.main;
        if (
          converted === text ||
          findMathAtCursor(view.state.doc.toString(), from)
        ) {
          // Unchanged text is the editor's own paste.
          if (text === plain) return false;
          event.preventDefault();
          const at = view.state.doc.lineAt(from).from;
          undoManager.stopCapturing();
          view.dispatch(
            line
              ? { changes: { from: at, insert: `${text}\n` } }
              : view.state.replaceSelection(text),
            { scrollIntoView: true, userEvent: "input.paste" },
          );
          undoManager.stopCapturing();
          return true;
        }
        event.preventDefault();
        // Two steps, so one undo gives back exactly what was pasted.
        undoManager.stopCapturing();
        view.dispatch(view.state.replaceSelection(text), {
          userEvent: "input.paste",
        });
        undoManager.stopCapturing();
        view.dispatch({
          changes: { from, to: from + text.length, insert: converted },
          selection: { anchor: from + converted.length },
          scrollIntoView: true,
          userEvent: "input",
        });
        undoManager.stopCapturing();
        notify.info("Turned $ maths into \\( \\). Undo to keep the $.");
        return true;
      },
    }),
  );
}

/**
 * Enter ends an undo step, so taking back a slip in a lecture never takes the
 * last ten minutes with it. Vim's own `o` stays one step with its text.
 */
function undoByLine({ undoManager }: Room): Extension {
  return EditorView.domEventObservers({
    keydown(event, view) {
      if (event.key === "Enter" && isEditorInsertMode(view)) {
        undoManager.stopCapturing();
      }
    },
  });
}

/** Lines kept clear around the caret, and the room Studio's dock covers. */
const caretRoom = EditorView.scrollMargins.of((view) => ({
  top: 8,
  bottom: view.dom.closest("[data-studio-dock]") ? 88 : 28,
}));

export function writingExtension(room: Room): Extension {
  return [writingSpot(room), pasteNote(room), undoByLine(room), caretRoom];
}
