import type {ReactNode} from 'react';

/** What went wrong, for whoever did it; nothing for no error. */
export function ErrorNote({error}: {error: unknown}): ReactNode {
  if (error === null || error === undefined) return null;
  return (
    <p className="note error" role="alert">
      {messageOf(error)}
    </p>
  );
}

/**
 * What an error says, as a sentence: without its code, `[not_found]`, and whose
 * it is, `fleet:`, which a call's error begins with.
 */
export function messageOf(error: unknown): string {
  const said = error instanceof Error ? error.message : String(error);
  const message = said.replace(/^\[\w+\] /u, '').replace(/^fleet: /u, '');
  return message.charAt(0).toUpperCase() + message.slice(1);
}
