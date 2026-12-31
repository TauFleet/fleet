import {useQuery} from '@tanstack/react-query';
import type {ReactNode} from 'react';
import {useNavigate} from 'react-router';
import {useApi} from '../../api/context.ts';
import {Form, LinesField, SelectField} from '../../ui/form.tsx';
import {Loaded} from '../../ui/loaded.tsx';
import {Page} from '../../ui/page.tsx';
import {pairsIn} from '../../ui/pairs.ts';
import {mountsIn} from './mounts.ts';

/** Where a box is made. */
export function NewBoxPage(): ReactNode {
  const {boxes, images} = useApi();
  const navigate = useNavigate();
  const admitted = useQuery({
    queryKey: ['images'],
    queryFn: () => images.list({}),
  });
  return (
    <Page title="New box">
      <Loaded asked={admitted}>
        {({images: there}) => (
          <Form
            submit="Make the box"
            action={async ({image, labels = '', env = '', mounts = ''}) => {
              const {id} = await boxes.create({
                image,
                labels: pairsIn(labels),
                env: pairsIn(env),
                mounts: mountsIn(mounts),
              });
              await navigate(`/boxes/${id}`);
            }}
          >
            <SelectField
              label="Image"
              name="image"
              options={Object.fromEntries(there.map(({name}) => [name, name]))}
            />
            <LinesField
              label="Labels"
              name="labels"
              hint="One on a line, as name=value."
              optional
            />
            <LinesField
              label="Environment"
              name="env"
              hint="One on a line, as NAME=value. Every program in the box has it."
              optional
            />
            <LinesField
              label="Volumes"
              name="mounts"
              hint="One on a line, as volume:/path, a volume by its id, with :ro after it for the box to read alone."
              optional
            />
          </Form>
        )}
      </Loaded>
    </Page>
  );
}
