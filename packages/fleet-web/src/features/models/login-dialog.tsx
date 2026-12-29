import {
  type AuthEvent,
  type AuthOption,
  type AuthPrompt,
  PromptKind,
  type Provider,
} from '@sleepymug/fleet-protocol/gateway';
import type {ReactNode} from 'react';
import {Dialog} from '../../ui/dialog.tsx';
import {ErrorNote} from '../../ui/error-note.tsx';
import {Form, SelectField, TextField} from '../../ui/form.tsx';
import {useLogin} from './use-login.ts';

/** A login to a provider: what it tells, and what it asks, until it is done. */
export function LoginDialog({
  provider: {name, title},
  option: {method},
  isPublic,
  onClose,
}: {
  provider: Provider;
  option: AuthOption;
  isPublic: boolean;
  onClose: () => void;
}): ReactNode {
  const asked = {provider: name, method, public: isPublic};
  const {state, answer} = useLogin(asked);
  const {events, prompts, isDone, error} = state;
  return (
    <Dialog title={`Log in to ${title}`} onClose={onClose}>
      {isPublic && (
        <p>Every user without a credential of its own will use it.</p>
      )}
      {events.map((event, index) => (
        // They are only added to, so an event's place is its own.
        <Told key={index} event={event} />
      ))}
      {prompts.map(prompt => (
        <Form
          key={prompt.id}
          submit="Continue"
          action={({value = ''}) => answer(prompt.id, value)}
        >
          <Asked prompt={prompt} />
        </Form>
      ))}
      {isDone && <p role="status">You are logged in.</p>}
      <ErrorNote error={error} />
      <div className="actions">
        <button type="button" onClick={onClose}>
          {isDone ? 'Done' : 'Cancel'}
        </button>
      </div>
    </Dialog>
  );
}

/** The field a prompt is answered in. */
function Asked({prompt}: {prompt: AuthPrompt}): ReactNode {
  const {kind, message, placeholder, options} = prompt;
  if (kind === PromptKind.SELECT) {
    const choices = options.map(({id, label, description}) => [
      id,
      description === '' ? label : `${label} – ${description}`,
    ]);
    return (
      <SelectField
        label={message}
        name="value"
        options={Object.fromEntries(choices) as Record<string, string>}
      />
    );
  }
  return (
    <TextField
      label={message}
      name="value"
      type={kind === PromptKind.SECRET ? 'password' : 'text'}
      hint={placeholder === '' ? undefined : placeholder}
    />
  );
}

/** Something a login tells. */
function Told({event: {event}}: {event: AuthEvent}): ReactNode {
  switch (event.case) {
    case 'info':
      return (
        <p>
          {event.value.message}{' '}
          {event.value.links.map(({url, label}) => (
            <Out key={url} to={url}>
              {label === '' ? url : label}
            </Out>
          ))}
        </p>
      );
    case 'authUrl':
      return (
        <p>
          <Out to={event.value.url}>Sign in there</Out>{' '}
          {event.value.instructions}
        </p>
      );
    case 'deviceCode':
      return (
        <p>
          Enter <code>{event.value.userCode}</code> at{' '}
          <Out to={event.value.verificationUri}>
            {event.value.verificationUri}
          </Out>
        </p>
      );
    case 'progress':
      return <p className="quiet">{event.value}</p>;
    default:
      return null;
  }
}

/** A link to another site, beside this page. */
function Out({to, children}: {to: string; children: string}): ReactNode {
  return (
    <a href={to} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}
