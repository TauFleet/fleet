import {useMutation} from '@tanstack/react-query';
import {type ReactNode, useState} from 'react';
import {Dialog} from './dialog.tsx';
import {ErrorNote} from './error-note.tsx';

/** A button that does something of the gateway's. */
interface ActionButtonProps {
  /** What it does, in a word or two. */
  label: string;
  /** What it does it to, for who does not see what is beside it. */
  of?: string;
  action: () => Promise<unknown>;
  /** What to say before it does what cannot be undone. */
  confirm?: string;
  disabled?: boolean;
}

/**
 * A button that does `action`, after asking if it is told to, and says why, if
 * it fails.
 */
export function ActionButton({
  label,
  of,
  action,
  confirm,
  disabled = false,
}: ActionButtonProps): ReactNode {
  const [asking, setAsking] = useState(false);
  const {mutate, isPending, error} = useMutation({mutationFn: action});
  const close = (): void => {
    setAsking(false);
  };
  const act = (): void => {
    mutate(undefined, {onSuccess: close});
  };
  return (
    <span className="action">
      <button
        type="button"
        aria-label={of === undefined ? undefined : `${label} ${of}`}
        className={confirm === undefined ? undefined : 'danger'}
        disabled={disabled || isPending}
        onClick={() => {
          if (confirm === undefined) {
            act();
          } else {
            setAsking(true);
          }
        }}
      >
        {label}
      </button>
      {asking ? (
        <Dialog title={`${label} ${of ?? ''}`.trim()} onClose={close}>
          <p>{confirm}</p>
          <ErrorNote error={error} />
          <div className="actions">
            <button type="button" onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              className="danger"
              disabled={isPending}
              onClick={act}
            >
              {label}
            </button>
          </div>
        </Dialog>
      ) : (
        <ErrorNote error={error} />
      )}
    </span>
  );
}
