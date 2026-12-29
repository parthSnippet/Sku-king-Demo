/**
 * What was typed into the long forms and is not saved yet. It stays while the user looks at other pages.
 * As long as there is any, the browser asks before the window is closed or loaded again.
 */
const drafts = new Map<string, unknown>();
const ask = (e: BeforeUnloadEvent) => e.preventDefault();

export const getDraft = (key: string): unknown => drafts.get(key);

/** Without a value the draft is dropped, because it was saved or undone. */
export function keepDraft(key: string, value?: unknown): void {
  if (value === undefined) drafts.delete(key);
  else drafts.set(key, value);
  if (drafts.size > 0) window.addEventListener('beforeunload', ask);
  else window.removeEventListener('beforeunload', ask);
}

/** For when all data was replaced: a draft of the old data would overwrite the new. */
export function dropAllDrafts(): void {
  for (const key of [...drafts.keys()]) keepDraft(key);
}
