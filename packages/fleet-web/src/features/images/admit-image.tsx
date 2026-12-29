import type {CheckImageResponse} from '@sleepymug/fleet-protocol/gateway';
import {type ReactNode, useState} from 'react';
import {useApi} from '../../api/context.ts';
import {reportOf} from '../../api/reason.ts';
import {Badge} from '../../ui/badge.tsx';
import {Form, TextField} from '../../ui/form.tsx';
import {Section} from '../../ui/page.tsx';
import {Table} from '../../ui/table.tsx';

/** Where an image is admitted, with the report of the check, if it fails. */
export function AdmitImage(): ReactNode {
  const {images} = useApi();
  const [report, setReport] = useState<CheckImageResponse>();
  return (
    <Section title="Admit an image">
      <Form
        submit="Check and admit"
        action={async ({name, image, description}) => {
          setReport(undefined);
          try {
            await images.admit({name, image, description});
          } catch (error) {
            setReport(reportOf(error));
            throw error;
          }
        }}
      >
        <TextField
          label="Image"
          name="image"
          hint="As Docker on the gateway’s machine names it. Docker must have it already."
        />
        <TextField
          label="Name"
          name="name"
          hint="What a box is made with it by. An image that has the name is replaced."
        />
        <TextField
          label="What it has"
          name="description"
          hint="Told to the agents in its boxes, such as: git, curl and python3."
          optional
        />
      </Form>
      {report !== undefined && <Report of={report} />}
    </Section>
  );
}

function Report({of: {requirements}}: {of: CheckImageResponse}): ReactNode {
  return (
    <Table
      label="Compatibility check"
      columns={[
        {
          header: 'Met',
          cell: ({met}) => (
            <Badge tone={met ? 'good' : 'bad'}>{met ? 'yes' : 'no'}</Badge>
          ),
        },
        {header: 'Requirement', cell: ({name}) => name},
        {header: 'Needs', cell: ({needs}) => needs},
        {header: 'Found', cell: ({found}) => found},
      ]}
      rows={requirements}
      keyOf={({name}) => name}
      empty="Nothing was checked."
    />
  );
}
