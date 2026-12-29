import type {HeldCap, Service} from '@sleepymug/fleet-protocol/gateway';
import {useQuery} from '@tanstack/react-query';
import type {ReactNode} from 'react';
import {useApi} from '../../api/context.ts';
import {Form, SelectField} from '../../ui/form.tsx';

/**
 * Where one of the caps the user signed in holds is granted to someone that
 * holds `held`; nothing, if there is none to grant.
 */
export function GrantCap({
  held,
  isUser,
  grant,
}: {
  held: readonly HeldCap[];
  /** Whether it is granted to a user, not to a box of the user's own. */
  isUser: boolean;
  grant: (cap: string) => Promise<unknown>;
}): ReactNode {
  const {caps, services} = useApi();
  const mine = useQuery({
    queryKey: ['caps', 'mine'],
    queryFn: () => caps.list({}),
  });
  const known = useQuery({
    queryKey: ['services'],
    queryFn: () => services.list({away: true}),
  });
  const offered = grantable(
    mine.data?.caps ?? [],
    held,
    isUser ? (known.data?.services ?? []) : undefined,
  );
  if (offered.length === 0) return null;
  return (
    <Form submit="Grant" action={({cap = ''}) => grant(cap)}>
      <SelectField
        label="Cap to grant"
        name="cap"
        unchosen="Choose one of yours"
        hint="A service’s call gives a box its client from the box’s next start."
        options={Object.fromEntries(offered.map(({cap}) => [cap, cap]))}
      />
    </Form>
  );
}

/**
 * Those of `mine` that are not among `held`, and that its holder can have. One
 * of a single thing, `<service>:<class>/<thing>`, is its maker's to share.
 * Another user has nothing of a private service, so with `services`, what there
 * is, only the public ones' are left.
 */
export function grantable(
  mine: readonly HeldCap[],
  held: readonly HeldCap[],
  services?: readonly Service[],
): HeldCap[] {
  const taken = new Set(held.map(({cap}) => cap));
  const isShared = (cap: string): boolean =>
    services === undefined ||
    services.some(
      ({name, public: isPublic}) => isPublic && cap.startsWith(`${name}:`),
    );
  return mine.filter(
    ({cap}) => !cap.includes('/') && !taken.has(cap) && isShared(cap),
  );
}
