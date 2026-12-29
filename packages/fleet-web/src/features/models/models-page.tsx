import {
  type AuthOption,
  CredentialSource,
  type Model,
  type Provider,
} from '@sleepymug/fleet-protocol/gateway';
import {useQuery} from '@tanstack/react-query';
import {type ReactNode, useState} from 'react';
import {useApi} from '../../api/context.ts';
import {useHolds} from '../../api/me.ts';
import {ActionButton} from '../../ui/action-button.tsx';
import {Badge} from '../../ui/badge.tsx';
import {Loaded} from '../../ui/loaded.tsx';
import {Page, Section} from '../../ui/page.tsx';
import {type Column, Table} from '../../ui/table.tsx';
import {LoginDialog} from './login-dialog.tsx';

/** The models the user can call, and the providers it has them from. */
export function ModelsPage(): ReactNode {
  const {models} = useApi();
  const providers = useQuery({
    queryKey: ['providers'],
    queryFn: () => models.providers({}),
  });
  const usable = useQuery({
    queryKey: ['models'],
    queryFn: () => models.list({}),
  });
  return (
    <Page title="Models">
      <Section title="Providers">
        <Loaded asked={providers}>
          {({providers: rows}) => <Providers rows={rows} />}
        </Loaded>
      </Section>
      <Section title="Models you can use">
        <Loaded asked={usable}>
          {({models: rows}) => (
            <Table
              label="Models"
              columns={MODELS}
              rows={rows.map(described)}
              keyOf={({id}) => id}
              empty="None: log in to a provider first."
            />
          )}
        </Loaded>
      </Section>
    </Page>
  );
}

/** What the UI shows of a model, of pi-ai's description of it. */
interface Described {
  readonly id: string;
  readonly name?: string;
  readonly contextWindow?: number;
}

function described({id, description}: Model): Described {
  return {...(JSON.parse(description) as Omit<Described, 'id'>), id};
}

const MODELS: ReadonlyArray<Column<Described>> = [
  {header: 'Model', cell: ({id}) => <code>{id}</code>},
  {header: 'Name', cell: ({name}) => name},
  {
    header: 'Context window',
    cell: ({contextWindow}) => contextWindow?.toLocaleString(),
    numeric: true,
  },
];

/** The providers, those the user can call first, each logged in to and out. */
function Providers({rows}: {rows: readonly Provider[]}): ReactNode {
  const [login, setLogin] = useState<Login>();
  const maySetPublic = useHolds('fleet:credentials.public');
  const columns: ReadonlyArray<Column<Provider>> = [
    {header: 'Provider', cell: ({title}) => title},
    {header: 'Credential', cell: ({credential}) => <Source of={credential} />},
    {
      header: 'Yours',
      cell: provider => (
        <Credential
          provider={provider}
          isSet={provider.credential === CredentialSource.OWN}
          onLogin={setLogin}
        />
      ),
    },
  ];
  const ofEveryone: Column<Provider> = {
    header: 'Every user’s',
    cell: provider => (
      <Credential
        provider={provider}
        isPublic
        isSet={provider.credential === CredentialSource.PUBLIC}
        onLogin={setLogin}
      />
    ),
  };
  const [ready, others] = partition(
    rows,
    ({credential}) => credential !== CredentialSource.NONE,
  );
  return (
    <>
      <Table
        label="Providers"
        columns={maySetPublic ? [...columns, ofEveryone] : columns}
        rows={[...ready, ...others]}
        keyOf={({name}) => name}
        empty="There are no providers."
      />
      {login !== undefined && (
        <LoginDialog
          {...login}
          onClose={() => {
            setLogin(undefined);
          }}
        />
      )}
    </>
  );
}

/** A login asked for. */
interface Login {
  readonly provider: Provider;
  readonly option: AuthOption;
  /** Whether for every user that has no credential of its own. */
  readonly isPublic: boolean;
}

/** Where a credential is set, by each way there is, and dropped. */
function Credential({
  provider,
  isPublic = false,
  isSet,
  onLogin,
}: {
  provider: Provider;
  isPublic?: boolean;
  /** Whether there is one to drop, as far as the user is told. */
  isSet: boolean;
  onLogin: (login: Login) => void;
}): ReactNode {
  const {models} = useApi();
  const {name, title, auth} = provider;
  const whose = isPublic ? `${title}, for every user` : title;
  return (
    <>
      {auth
        .filter(({login}) => login)
        .map(option => (
          <button
            key={option.method}
            type="button"
            aria-label={`${wayOf(option)}: ${whose}`}
            onClick={() => {
              onLogin({provider, option, isPublic});
            }}
          >
            {wayOf(option)}
          </button>
        ))}
      {isSet && (
        <ActionButton
          label="Log out"
          of={whose}
          action={() => models.logout({provider: name, public: isPublic})}
          confirm="The credential is dropped. Calls that use it fail from then on."
        />
      )}
    </>
  );
}

function wayOf({loginLabel, name}: AuthOption): string {
  return loginLabel === '' ? name : loginLabel;
}

function Source({of}: {of: CredentialSource}): ReactNode {
  if (of === CredentialSource.OWN) return <Badge tone="good">yours</Badge>;
  if (of === CredentialSource.PUBLIC) {
    return <Badge tone="good">every user’s</Badge>;
  }
  return <Badge tone="quiet">none</Badge>;
}

function partition<T>(
  items: readonly T[],
  isFirst: (item: T) => boolean,
): [T[], T[]] {
  return [items.filter(isFirst), items.filter(item => !isFirst(item))];
}
