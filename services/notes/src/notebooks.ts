/**
 * fleet-notes' notebooks: one for each box, kept in memory for as long as
 * the server runs, as a demo of a service needs no more.
 * @module @sleepymug/fleet-notes/notebooks
 */

/** A note, as a notebook keeps it. */
export interface Kept {
  id: number;
  text: string;
  tags: string[];
  written: Date;
}

/** Every box's notebook, by its name. */
export class Notebooks {
  private readonly notebooks = new Map<string, Kept[]>();

  /** Keep a note in a notebook, and give it back. */
  add(
    notebook: string,
    text: string,
    tags: readonly string[],
    now: Date = new Date(),
  ): Kept {
    const notes = this.notebooks.get(notebook) ?? [];
    const note: Kept = {
      id: notes.length + 1,
      text,
      tags: [...tags],
      written: now,
    };
    this.notebooks.set(notebook, [...notes, note]);
    return note;
  }

  /** The notes of a notebook with a tag, oldest first. */
  tagged(notebook: string, tag: string): Kept[] {
    return (this.notebooks.get(notebook) ?? []).filter(note =>
      note.tags.includes(tag),
    );
  }
}
