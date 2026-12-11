import '@xterm/xterm/css/xterm.css';
import { Terminal } from '@xterm/xterm';
import { useEffect, useRef, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import {
  ATTACH_ANSWER_MESSAGES,
  AttachAnswer,
  type FetchLike,
  fitSize,
  followTerminal,
  sendKeys,
  sendResize,
  type TerminalSize,
} from './attach-client';

/** How the terminal draws its text. */
const FONT = { family: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', size: 13 } as const;
/** How many characters a measurement spans, so one character's width is read to a fraction of a pixel. */
const MEASURED_CHARACTERS = 50;
/** How long the size settles before it is sent, so dragging a window sends one resize rather than hundreds. */
const RESIZE_SETTLE_MS = 150;

/** Where an attached terminal stands. */
const AttachState = {
  Connecting: 'connecting',
  Attached: 'attached',
  /** The stream ended: the worker dropped the terminal. */
  Ended: 'ended',
} as const;
type AttachState = (typeof AttachState)[keyof typeof AttachState];

/** What an attached terminal is given. */
export interface AttachedTerminalProps {
  /** The run whose terminal it is. */
  runId: string;
  /** What the terminal is called: Claude Code, or opencode. */
  terminalName: string;
  /** The run it followed before this one, when a later run took the terminal over while it was open. */
  tookOverFrom: string | null;
}

/** The browser's fetch, bound, for the doors. */
const browserFetch: FetchLike = (url, init) => fetch(url, init);

/**
 * Measures one character of the terminal's font.
 *
 * @param host - Where the terminal is, which the measurement is put in for a moment.
 * @returns Its width and height in pixels.
 */
function measureCell(host: HTMLElement): { width: number; height: number } {
  const probe = document.createElement('span');
  probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font-family:${FONT.family};font-size:${FONT.size}px;line-height:normal`;
  probe.textContent = 'W'.repeat(MEASURED_CHARACTERS);
  host.appendChild(probe);
  const box = probe.getBoundingClientRect();
  probe.remove();
  return { width: box.width / MEASURED_CHARACTERS, height: box.height };
}

/**
 * A run's terminal, live, that a person types into: what the run printed (the recent part first), then what it
 * prints; each key sent to it, and the box's size whenever it changes.
 */
export function AttachedTerminal({ runId, terminalName, tookOverFrom }: AttachedTerminalProps) {
  const host = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<AttachState>(AttachState.Connecting);
  const [problem, setProblem] = useState<AttachAnswer | null>(null);

  useEffect(() => {
    const element = host.current;
    if (element === null) {
      return;
    }
    setState(AttachState.Connecting);
    setProblem(null);
    const term = new Terminal({ fontFamily: FONT.family, fontSize: FONT.size, cursorBlink: true, scrollback: 5000 });
    term.open(element);
    term.focus();
    const typed = term.onData((text) => {
      void sendKeys(runId, text, browserFetch).then((answer) => {
        setProblem(answer === AttachAnswer.Ok ? null : answer);
      });
    });
    const stop = followTerminal(
      runId,
      {
        onBytes: (bytes) => {
          setState(AttachState.Attached);
          term.write(bytes);
        },
        onEnd: () => setState(AttachState.Ended),
        onError: (answer) => {
          setState(AttachState.Ended);
          setProblem(answer);
        },
      },
      browserFetch,
    );

    let sent: TerminalSize | null = null;
    let timer: number | null = null;
    const refit = () => {
      const size = fitSize({ width: element.clientWidth, height: element.clientHeight }, measureCell(element));
      if (size.cols !== term.cols || size.rows !== term.rows) {
        term.resize(size.cols, size.rows);
      }
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      timer = window.setTimeout(() => {
        if (sent?.cols === size.cols && sent.rows === size.rows) {
          return;
        }
        sent = size;
        void sendResize(runId, size, browserFetch).then((answer) => {
          if (answer !== AttachAnswer.Ok) {
            setProblem(answer);
          }
        });
      }, RESIZE_SETTLE_MS);
    };
    const observer = new ResizeObserver(refit);
    observer.observe(element);
    refit();

    return () => {
      observer.disconnect();
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      stop();
      typed.dispose();
      term.dispose();
    };
  }, [runId]);

  return (
    <div className="grid gap-3">
      <p className="text-foreground/70 text-sm" aria-live="polite">
        {state === AttachState.Connecting ? 'Attaching…' : null}
        {state === AttachState.Attached
          ? tookOverFrom === null
            ? `Attached. What you type goes straight to ${terminalName}.`
            : 'A later run took this terminal over. You are attached to it now.'
          : null}
        {state === AttachState.Ended ? 'The terminal closed: the worker let it go.' : null}
      </p>
      {problem === null || problem === AttachAnswer.Ok ? null : (
        <Alert variant="destructive" title="Not attached" description={ATTACH_ANSWER_MESSAGES[problem]} />
      )}
      <div ref={host} className="relative h-[65vh] min-h-64 overflow-hidden rounded-md border border-foreground/10" />
    </div>
  );
}
