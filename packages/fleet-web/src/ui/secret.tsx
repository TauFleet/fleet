import {type ReactNode, useState} from 'react';

/** A secret said this once, to be copied now. */
export function Secret({
  title,
  children,
}: {
  title: string;
  children: string;
}): ReactNode {
  const [copied, setCopied] = useState(false);
  const copy = async (): Promise<void> => {
    await navigator.clipboard.writeText(children);
    setCopied(true);
  };
  // A browser gives a page the clipboard over TLS, or on this machine, alone.
  const canCopy = 'clipboard' in navigator;
  return (
    <div className="note secret" role="status">
      <p>{title} Copy it now: it is not shown again.</p>
      <code>{children}</code>
      {canCopy && (
        <button type="button" onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      )}
    </div>
  );
}
