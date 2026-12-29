import '@xterm/xterm/css/xterm.css';
import {FitAddon} from '@xterm/addon-fit';
import {Terminal} from '@xterm/xterm';
import {type ReactNode, useEffect, useRef, useState} from 'react';
import {Link, useParams} from 'react-router';
import {openTerminal} from '../../api/terminal.ts';
import {Page} from '../../ui/page.tsx';

/** How a terminal ended: its shell's exit code, or none for one lost. */
interface Ended {
  readonly code: number | undefined;
}

/** A shell in a box. */
export function TerminalPage(): ReactNode {
  const {box = ''} = useParams();
  const [ended, setEnded] = useState<Ended>();
  // Each terminal is one of its own, which another takes the place of.
  const [attempt, setAttempt] = useState(1);
  return (
    <Page
      title={`Terminal in ${box}`}
      actions={
        <Link className="button" to={`/boxes/${box}`}>
          The box
        </Link>
      }
    >
      <Screen key={`${box} ${attempt}`} box={box} onEnd={setEnded} />
      {ended !== undefined && (
        <p className="note" role="status">
          {sayEnd(ended)}{' '}
          <button
            type="button"
            onClick={() => {
              setEnded(undefined);
              setAttempt(attempt + 1);
            }}
          >
            Open another
          </button>
        </p>
      )}
    </Page>
  );
}

function sayEnd({code}: Ended): string {
  return code === undefined
    ? 'The terminal was lost, or did not open: is the box started?'
    : `The shell exited with ${code}.`;
}

/** A terminal's screen, which types into it, and whose size it takes. */
function Screen({
  box,
  onEnd,
}: {
  box: string;
  onEnd: (ended: Ended) => void;
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const screen = new Terminal({cursorBlink: true, fontSize: 14});
    const fit = new FitAddon();
    screen.loadAddon(fit);
    screen.open(element);
    fit.fit();
    screen.focus();
    const terminal = openTerminal(box, screen, {
      onOutput: bytes => {
        screen.write(bytes);
      },
      onEnd: code => {
        onEnd({code});
      },
    });
    screen.onData(terminal.type);
    screen.onResize(terminal.resize);
    const resized = new ResizeObserver(() => {
      fit.fit();
    });
    resized.observe(element);
    return () => {
      resized.disconnect();
      terminal.close();
      screen.dispose();
    };
  }, [box, onEnd]);
  return <div ref={ref} className="terminal" />;
}
