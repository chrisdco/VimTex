import type { Extension, Range } from "@codemirror/state";
import {
  Decoration,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type EditorView,
  type ViewUpdate,
} from "@codemirror/view";
import { yCollab, yRemoteSelections, ySyncFacet } from "y-codemirror.next";
import type { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";

/**
 * Other people's carets and selections: the job of y-codemirror's own
 * `yRemoteSelections`, but with no text in the caret's element. When somebody
 * types over a selection, Chrome can move such text into the line, and the
 * editor then reads the other person's name as part of the note.
 */

class CaretWidget extends WidgetType {
  private readonly color: string;
  private readonly name: string;

  constructor(color: string, name: string) {
    super();
    this.color = color;
    this.name = name;
  }

  toDOM(): HTMLElement {
    const part = (name: string) => {
      const el = document.createElement("span");
      el.className = name;
      return el;
    };
    const caret = part("cm-ySelectionCaret");
    caret.style.backgroundColor = this.color;
    caret.style.borderColor = this.color;
    const label = part("cm-ySelectionInfo");
    label.dataset.name = this.name;
    caret.append(part("cm-ySelectionCaretDot"), label);
    return caret;
  }

  eq(other: CaretWidget): boolean {
    return other.color === this.color && other.name === this.name;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

type Peer = {
  cursor?: { anchor?: unknown; head?: unknown } | null;
  user?: { name?: string; color?: string; colorLight?: string };
};

class RemoteCarets {
  decorations: DecorationSet = Decoration.none;
  private readonly text: Y.Text;
  private readonly awareness: Awareness;
  private readonly onAwareness: (change: Record<"added" | "updated" | "removed", number[]>) => void;

  constructor(view: EditorView) {
    const conf = view.state.facet(ySyncFacet);
    this.text = conf.ytext;
    this.awareness = conf.awareness;
    this.onAwareness = ({ added, updated, removed }) => {
      const own = this.awareness.clientID;
      if ([...added, ...updated, ...removed].some((id) => id !== own)) view.dispatch({});
    };
    this.awareness.on("change", this.onAwareness);
  }

  destroy(): void {
    this.awareness.off("change", this.onAwareness);
  }

  update(update: ViewUpdate): void {
    this.shareOwn(update);
    const found: Range<Decoration>[] = [];
    for (const [id, peer] of this.awareness.getStates() as Map<number, Peer>) {
      if (id !== this.awareness.clientID) this.draw(peer, update, found);
    }
    this.decorations = Decoration.set(found, true);
  }

  private shareOwn({ view, state }: ViewUpdate): void {
    const own = this.awareness.getLocalState() as Peer | null;
    if (!own || !view.hasFocus || !view.dom.ownerDocument.hasFocus()) return;
    const at = (index: number) => Y.createRelativePositionFromTypeIndex(this.text, index);
    const { main } = state.selection;
    const next = { anchor: at(main.anchor), head: at(main.head) };
    const same = (a: unknown, b: Y.RelativePosition) =>
      Y.compareRelativePositions(a ? Y.createRelativePositionFromJSON(a) : null, b);
    if (same(own.cursor?.anchor, next.anchor) && same(own.cursor?.head, next.head)) return;
    this.awareness.setLocalStateField("cursor", next);
  }

  private place(json: unknown): number | null {
    if (!json || !this.text.doc) return null;
    const found = Y.createAbsolutePositionFromRelativePosition(
      Y.createRelativePositionFromJSON(json),
      this.text.doc,
    );
    return found?.type === this.text ? found.index : null;
  }

  private draw(peer: Peer, { state }: ViewUpdate, out: Range<Decoration>[]): void {
    const anchor = this.place(peer.cursor?.anchor);
    const head = this.place(peer.cursor?.head);
    if (anchor === null || head === null) return;
    const { name = "Anonymous", color = "#30bced" } = peer.user ?? {};
    const style = `background-color: ${peer.user?.colorLight ?? `${color}33`}`;
    const [from, to] = anchor < head ? [anchor, head] : [head, anchor];
    const first = state.doc.lineAt(from);
    const last = state.doc.lineAt(to);
    const mark = Decoration.mark({ attributes: { style }, class: "cm-ySelection" });
    const paint = (a: number, b: number) => a < b && out.push(mark.range(a, b));
    if (first.number === last.number) paint(from, to);
    else {
      paint(from, first.to);
      paint(last.from, to);
      const whole = Decoration.line({ attributes: { style, class: "cm-yLineSelection" } });
      for (let n = first.number + 1; n < last.number; n += 1) {
        out.push(whole.range(state.doc.line(n).from));
      }
    }
    // Your own caret stays outside their selection.
    const side = head > anchor ? -1 : 1;
    out.push(Decoration.widget({ side, widget: new CaretWidget(color, name) }).range(head));
  }
}

const remoteCarets = ViewPlugin.fromClass(RemoteCarets, {
  decorations: (carets) => carets.decorations,
});

/** `yCollab`, with the carets above in place of its own. */
export function collabExtension(
  text: Y.Text,
  awareness: Awareness,
  undoManager: Y.UndoManager,
): Extension {
  const parts = yCollab(text, awareness, { undoManager }) as Extension[];
  return parts.map((part) => (part === yRemoteSelections ? remoteCarets : part));
}
