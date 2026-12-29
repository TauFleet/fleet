import type {ReactNode} from 'react';

/** A column of a table of `Row`s. */
export interface Column<Row> {
  readonly header: string;
  readonly cell: (row: Row) => ReactNode;
  /** Whether it holds numbers, which line up at their ends. */
  readonly numeric?: boolean;
}

/** A table, or, with no rows, what `empty` says. */
export function Table<Row>({
  label,
  columns,
  rows,
  keyOf,
  empty,
}: {
  /** What the rows are, for who does not see the page. */
  label: string;
  columns: ReadonlyArray<Column<Row>>;
  rows: readonly Row[];
  keyOf: (row: Row) => string;
  empty: string;
}): ReactNode {
  if (rows.length === 0) return <p className="note">{empty}</p>;
  return (
    <div className="table">
      <table aria-label={label}>
        <thead>
          <tr>
            {columns.map(({header, numeric}) => (
              <th key={header} scope="col" className={alignment(numeric)}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={keyOf(row)}>
              {columns.map(({header, cell, numeric}) => (
                <td key={header} className={alignment(numeric)}>
                  {cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function alignment(numeric = false): string | undefined {
  return numeric ? 'numeric' : undefined;
}
