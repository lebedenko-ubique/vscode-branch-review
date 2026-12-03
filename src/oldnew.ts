import * as vscode from 'vscode';
import { ReviewModel } from './review';
import { diffLines, LineChange } from './linediff';
import { parseBaseUri, relativeToRoot } from './uris';

/** The base version and the working file of one review file, open as two plain editors. */
export interface OldNewPair {
  reviewPath: string;
  old: vscode.TextEditor;
  new: vscode.TextEditor;
}

/**
 * Highlights changed lines when a file's base version and working file are open side by side
 * as plain editors (Old | New): unlike the diff editor, neither side gets padding lines.
 */
export class OldNewDecorator implements vscode.Disposable {
  private readonly removed = lines('diffEditor.removedLineBackground', 'diffEditorOverview.removedForeground');
  private readonly inserted = lines('diffEditor.insertedLineBackground', 'diffEditorOverview.insertedForeground');
  /** Where the other side has lines that this side doesn't. */
  private readonly insertedHere = marker('diffEditorOverview.insertedForeground');
  private readonly removedHere = marker('diffEditorOverview.removedForeground');
  private readonly disposables: vscode.Disposable[] = [];
  private readonly cache = new Map<string, { key: string; changes: LineChange[] }>();
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly model: ReviewModel) {
    this.disposables.push(
      this.removed,
      this.inserted,
      this.insertedHere,
      this.removedHere,
      vscode.window.onDidChangeVisibleTextEditors(() => this.render()),
      vscode.window.tabGroups.onDidChangeTabs(() => this.render()),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (this.pairs().some((p) => p.new.document === e.document)) {
          this.scheduleRender();
        }
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('diffEditor.ignoreTrimWhitespace')) {
          this.render();
        }
      }),
      { dispose: () => this.timer && clearTimeout(this.timer) }
    );
  }

  /** Visible Old | New pairs. */
  pairs(): OldNewPair[] {
    const root = this.model.root;
    if (!root) {
      return [];
    }
    const plain = vscode.window.visibleTextEditors.filter(isPlainEditor);
    const result: OldNewPair[] = [];
    for (const old of plain) {
      const q = parseBaseUri(old.document.uri);
      if (!q?.sha) {
        continue;
      }
      const newEditor = plain.find((e) => relativeToRoot(root, e.document.uri) === q.reviewPath);
      if (newEditor) {
        result.push({ reviewPath: q.reviewPath, old, new: newEditor });
      }
    }
    return result;
  }

  /** The pair the active editor belongs to. */
  activePair(): OldNewPair | undefined {
    const active = vscode.window.activeTextEditor;
    return active ? this.pairs().find((p) => p.old === active || p.new === active) : undefined;
  }

  changes(oldDoc: vscode.TextDocument, newDoc: vscode.TextDocument): LineChange[] {
    const ignoreWs = vscode.workspace.getConfiguration('diffEditor').get<boolean>('ignoreTrimWhitespace', true);
    const id = `${oldDoc.uri}|${newDoc.uri}`;
    const key = `${oldDoc.version}|${newDoc.version}|${ignoreWs}`;
    const hit = this.cache.get(id);
    if (hit?.key === key) {
      return hit.changes;
    }
    const linesOf = (doc: vscode.TextDocument) =>
      Array.from({ length: doc.lineCount }, (_, i) => (ignoreWs ? doc.lineAt(i).text.trim() : doc.lineAt(i).text));
    const changes = diffLines(linesOf(oldDoc), linesOf(newDoc));
    this.cache.set(id, { key, changes });
    return changes;
  }

  render(): void {
    const decorated = new Set<vscode.TextEditor>();
    for (const pair of this.pairs()) {
      const changes = this.changes(pair.old.document, pair.new.document);
      const blocks = (start: number, end: number) => (end > start ? [new vscode.Range(start, 0, end - 1, 0)] : []);
      const gaps = (start: number, end: number, otherStart: number, otherEnd: number, doc: vscode.TextDocument) =>
        end === start && otherEnd > otherStart ? [doc.lineAt(Math.min(start, doc.lineCount - 1)).range] : [];
      pair.old.setDecorations(this.removed, changes.flatMap((c) => blocks(c.aStart, c.aEnd)));
      pair.old.setDecorations(this.insertedHere, changes.flatMap((c) => gaps(c.aStart, c.aEnd, c.bStart, c.bEnd, pair.old.document)));
      pair.new.setDecorations(this.inserted, changes.flatMap((c) => blocks(c.bStart, c.bEnd)));
      pair.new.setDecorations(this.removedHere, changes.flatMap((c) => gaps(c.bStart, c.bEnd, c.aStart, c.aEnd, pair.new.document)));
      decorated.add(pair.old).add(pair.new);
    }
    for (const editor of vscode.window.visibleTextEditors) {
      if (!decorated.has(editor)) {
        for (const type of [this.removed, this.inserted, this.insertedHere, this.removedHere]) {
          editor.setDecorations(type, []);
        }
      }
    }
  }

  private scheduleRender(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => this.render(), 150);
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

/** True for an editor that is the active tab of its group as a normal text editor (not one side of a diff). */
function isPlainEditor(editor: vscode.TextEditor): boolean {
  const group = vscode.window.tabGroups.all.find((g) => g.viewColumn === editor.viewColumn);
  const input = group?.activeTab?.input;
  return input instanceof vscode.TabInputText && input.uri.toString() === editor.document.uri.toString();
}

function lines(background: string, ruler: string): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    backgroundColor: new vscode.ThemeColor(background),
    overviewRulerColor: new vscode.ThemeColor(ruler),
    overviewRulerLane: vscode.OverviewRulerLane.Center,
  });
}

/** A line across the top of the line where the other side's extra lines would go. */
function marker(color: string): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    borderColor: new vscode.ThemeColor(color),
    borderStyle: 'solid',
    borderWidth: '2px 0 0 0',
    overviewRulerColor: new vscode.ThemeColor(color),
    overviewRulerLane: vscode.OverviewRulerLane.Center,
  });
}
