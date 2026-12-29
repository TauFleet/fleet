import {useMutation} from '@tanstack/react-query';
import {type ReactNode, useId} from 'react';
import {ErrorNote} from './error-note.tsx';

/** What is entered in a form, each field's text by its name. */
export type Entered = Readonly<Record<string, string>>;

/**
 * A form that does `action` with what is entered, is emptied once it did, and
 * says why, if it fails.
 */
export function Form({
  submit,
  action,
  children,
}: {
  /** What its button says. */
  submit: string;
  action: (entered: Entered) => Promise<unknown>;
  children: ReactNode;
}): ReactNode {
  const {mutate, isPending, error} = useMutation({mutationFn: action});
  return (
    <form
      onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const onSuccess = (): void => {
          form.reset();
        };
        mutate(enteredIn(form), {onSuccess});
      }}
    >
      {children}
      <ErrorNote error={error} />
      <button type="submit" className="primary" disabled={isPending}>
        {submit}
      </button>
    </form>
  );
}

/** What is entered in `form`, as text: a box checked is `on`. */
function enteredIn(form: HTMLFormElement): Entered {
  const entries = [...new FormData(form)];
  return Object.fromEntries(
    entries.map(([name, value]) => [
      name,
      typeof value === 'string' ? value : '',
    ]),
  );
}

/** A field of a form's, with what it is above it, and more below. */
interface FieldProps {
  label: string;
  /** What the form's action has it by. */
  name: string;
  hint?: string;
  optional?: boolean;
}

/** A line of text. */
export function TextField({
  label,
  name,
  hint,
  optional = false,
  type = 'text',
  autoComplete = 'off',
}: FieldProps & {
  type?: 'text' | 'password';
  autoComplete?: string;
}): ReactNode {
  const id = useId();
  return (
    <Field id={id} label={label} hint={hint} optional={optional}>
      <input
        id={id}
        name={name}
        type={type}
        autoComplete={autoComplete}
        required={!optional}
        aria-describedby={hintId(id, hint)}
      />
    </Field>
  );
}

/** Lines of text. */
export function LinesField({
  label,
  name,
  hint,
  optional = false,
}: FieldProps): ReactNode {
  const id = useId();
  return (
    <Field id={id} label={label} hint={hint} optional={optional}>
      <textarea
        id={id}
        name={name}
        rows={3}
        required={!optional}
        aria-describedby={hintId(id, hint)}
      />
    </Field>
  );
}

/**
 * One of several, each by its value, with what it says: the first, unless
 * `unchosen` asks for a choice.
 */
export function SelectField({
  label,
  name,
  hint,
  options,
  unchosen,
}: Omit<FieldProps, 'optional'> & {
  options: Readonly<Record<string, string>>;
  unchosen?: string;
}): ReactNode {
  const id = useId();
  return (
    <Field id={id} label={label} hint={hint} optional={false}>
      <select id={id} name={name} required aria-describedby={hintId(id, hint)}>
        {unchosen !== undefined && <option value="">{unchosen}</option>}
        {Object.entries(options).map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </Field>
  );
}

function Field({
  id,
  label,
  hint,
  optional,
  children,
}: {
  id: string;
  label: string;
  hint: string | undefined;
  optional: boolean;
  children: ReactNode;
}): ReactNode {
  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {optional && <span className="quiet"> (optional)</span>}
      </label>
      {children}
      {hint !== undefined && (
        <p id={hintId(id, hint)} className="quiet">
          {hint}
        </p>
      )}
    </div>
  );
}

function hintId(id: string, hint: string | undefined): string | undefined {
  return hint === undefined ? undefined : `${id}-hint`;
}
