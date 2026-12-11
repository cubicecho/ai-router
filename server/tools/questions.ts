import { randomBytes } from 'node:crypto';
import type { ElicitHandler, ElicitRequestParams } from '@cubicecho/agent-mcp-pool';
import { type CallToolResult, type ElicitResult, inputRequired, specTypeSchemas } from '@cubicecho/mcp-host';

// A question a workspace's server asks mid-call (`elicitation/create`), put to the client whose call caused it. The
// pool names the call (`CallOptions.onElicit`); this module carries the question from there to that call's client.

/** A request answered with a question for the client, which it retries with the answer. */
export type InputRequiredResult = ReturnType<typeof inputRequired>;

/** The answer a server gets when the client can't be asked. */
const DECLINED: ElicitResult = { action: 'decline' };
/** The method an embedded question carries in `inputRequests`. */
const ELICIT_METHOD = 'elicitation/create';
/** The elicitation mode a question that names none is asked in, as the spec has it. */
const FORM_MODE = 'form';
/** Bytes in a waiting call's `requestState`: random, so one can't be guessed. */
const STATE_BYTES = 24;

/** The client capabilities a question is asked under, as far as they are read here. */
export interface AskingClient {
  elicitation?: { form?: object; url?: object };
}

/** One round of a 2026-07-28 client's `tools/call`: the first, or a retry carrying an answer. */
export interface CallRound {
  /** Aborts when the client ends this request. */
  signal: AbortSignal;
  /** Whether the client declared form elicitation on this request. */
  canAsk: boolean;
  /** The `requestState` the client echoed back, when it retries. */
  requestState: string | undefined;
  /** The answers the client sent, by the keys the door asked under. */
  inputResponses: Record<string, unknown> | undefined;
}

/** Runs one tool call, with who answers its server's questions. A failure is a result with `isError`. */
export type RunCall = (onElicit: ElicitHandler, signal: AbortSignal) => Promise<CallToolResult>;

/**
 * The tool calls of 2026-07-28 clients whose server asked a question. Such a call keeps running in the app while its
 * request is answered `input_required`; the client's retry, naming it by `requestState`, carries the answer to the
 * server and waits for what the call does next.
 */
export interface QuestionRelay {
  /**
   * Runs a call, or goes on with the one a retry names.
   *
   * @param workspaceId - The workspace the request came through; a waiting call is only ever resumed through it.
   * @param name - The tool, as the client named it; a retry must name the same.
   * @param round - The request.
   * @param run - Starts the call, when the request is not a retry.
   * @returns The call's result, or the server's next question as `input_required`.
   */
  call(
    workspaceId: string,
    name: string,
    round: CallRound,
    run: RunCall,
  ): Promise<CallToolResult | InputRequiredResult>;
  /** Stops every waiting call. Called once, on shutdown. */
  close(): void;
}

/** Something a running call did: asked a question, or finished. */
type Step = { question: ElicitRequestParams; answer: (result: ElicitResult) => void } | { result: CallToolResult };

/** A call running in the app, its steps read one at a time. */
interface RunningCall {
  /** The next step not yet read, waiting for it if there is none yet. */
  next(): Promise<Step>;
  /** Aborts the call. */
  stop: AbortController;
}

/** A call whose client was asked a question and has not come back with the answer yet. */
interface WaitingCall {
  workspaceId: string;
  name: string;
  call: RunningCall;
  /** The key the question was asked under in `inputRequests`. */
  key: string;
  question: ElicitRequestParams;
  answer: (result: ElicitResult) => void;
  /** Stops the call when the client doesn't come back in time. */
  expiry: NodeJS.Timeout;
}

/**
 * Whether a client declared that it answers form questions. A bare `elicitation: {}` counts, as before modes.
 *
 * @param capabilities - What the client declared.
 * @returns True when it may be asked a form.
 */
export function asksForms(capabilities: AskingClient | undefined): boolean {
  const elicitation = capabilities?.elicitation;
  if (elicitation === undefined) {
    return false;
  }
  return elicitation.form !== undefined || elicitation.url === undefined;
}

/**
 * Whether a question is a form, the only mode the door's connections declare.
 *
 * @param question - The server's question.
 * @returns True for a form.
 */
function isForm(question: ElicitRequestParams): boolean {
  return (question.mode ?? FORM_MODE) === FORM_MODE;
}

/**
 * Builds the handler that asks a 2025-era client in a session, on the stream of the request that made the call.
 *
 * @param send - Sends `elicitation/create` related to that request.
 * @returns The handler; a question that is not a form is declined.
 */
export function askOnSession(
  send: (question: ElicitRequestParams, signal: AbortSignal) => Promise<ElicitResult>,
): ElicitHandler {
  return (_serverId, question, { signal }) => (isForm(question) ? send(question, signal) : DECLINED);
}

/**
 * Reads the client's answer to a question.
 *
 * @param value - What the client sent under the question's key.
 * @returns The answer, or undefined when it sent none or something that is not an elicitation result.
 */
function answerOf(value: unknown): ElicitResult | undefined {
  if (value === undefined) {
    return undefined;
  }
  const checked = specTypeSchemas.ElicitResult['~standard'].validate(value);
  if (checked instanceof Promise || checked.issues !== undefined) {
    return undefined;
  }
  return checked.value;
}

/**
 * Words a refusal for the client.
 *
 * @param text - Why.
 * @returns A result with `isError`.
 */
function refusal(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

/**
 * Starts a call whose questions are queued as steps, for the client's requests to read one at a time.
 *
 * @param run - The call.
 * @returns The running call.
 */
function startCall(run: RunCall): RunningCall {
  const stop = new AbortController();
  const queued: Step[] = [];
  let waiter: ((step: Step) => void) | undefined;
  const emit = (step: Step) => {
    const reader = waiter;
    waiter = undefined;
    if (reader === undefined) {
      queued.push(step);
      return;
    }
    reader(step);
  };
  const onElicit: ElicitHandler = (_serverId, question) => new Promise((answer) => emit({ question, answer }));
  run(onElicit, stop.signal).then(
    (result) => emit({ result }),
    (error: unknown) => emit({ result: refusal(error instanceof Error ? error.message : String(error)) }),
  );
  return {
    next: () => {
      const step = queued.shift();
      if (step !== undefined) {
        return Promise.resolve(step);
      }
      return new Promise((resolve) => {
        waiter = resolve;
      });
    },
    stop,
  };
}

/**
 * Builds the relay.
 *
 * @param questionWaitMs - How long a call waits for its client to come back with an answer before it is stopped.
 * @returns The relay.
 */
export function createQuestionRelay(questionWaitMs: number): QuestionRelay {
  /** The calls waiting on an answer, by the `requestState` their client was given. */
  const waiting = new Map<string, WaitingCall>();
  let asked = 0;

  /**
   * Reads what a call does next, while this request is open: it is stopped when the client ends the request.
   *
   * @param call - The call.
   * @param signal - The request's.
   * @returns The step.
   */
  const nextStep = async (call: RunningCall, signal: AbortSignal): Promise<Step> => {
    const stop = () => call.stop.abort();
    if (signal.aborted) {
      stop();
    }
    signal.addEventListener('abort', stop, { once: true });
    try {
      return await call.next();
    } finally {
      signal.removeEventListener('abort', stop);
    }
  };

  /**
   * Answers the request with what the call does next: its result, or its next question, the call kept waiting for
   * the client's retry.
   *
   * @param workspaceId - The workspace the call runs for.
   * @param name - The tool.
   * @param call - The call.
   * @param signal - The request's.
   * @returns The result, or `input_required`.
   */
  const answerWith = async (
    workspaceId: string,
    name: string,
    call: RunningCall,
    signal: AbortSignal,
  ): Promise<CallToolResult | InputRequiredResult> => {
    const step = await nextStep(call, signal);
    if ('result' in step) {
      return step.result;
    }
    const { question, answer } = step;
    if (!isForm(question)) {
      answer(DECLINED);
      return answerWith(workspaceId, name, call, signal);
    }
    asked += 1;
    return park({ workspaceId, name, call, key: `question-${asked}`, question, answer });
  };

  /**
   * Keeps a call waiting for its client's answer, under a fresh `requestState`.
   *
   * @param held - The call and its question.
   * @returns The question, as `input_required`.
   */
  const park = (held: Omit<WaitingCall, 'expiry'>): InputRequiredResult => {
    const state = randomBytes(STATE_BYTES).toString('base64url');
    const expiry = setTimeout(() => {
      waiting.delete(state);
      held.call.stop.abort();
    }, questionWaitMs);
    expiry.unref();
    waiting.set(state, { ...held, expiry });
    return inputRequired({
      inputRequests: { [held.key]: { method: ELICIT_METHOD, params: held.question } },
      requestState: state,
    });
  };

  return {
    call: (workspaceId, name, round, run) => {
      const { requestState, inputResponses, signal } = round;
      if (requestState === undefined) {
        // A client that can't be asked has its server's questions declined, as the pool does with no handler.
        return round.canAsk ? answerWith(workspaceId, name, startCall(run), signal) : run(() => DECLINED, signal);
      }
      const held = waiting.get(requestState);
      // Another workspace's or another tool's state is answered as one that expired, so it can't be probed.
      const isTheirs = held?.workspaceId === workspaceId && held.name === name;
      if (held === undefined || !isTheirs) {
        return Promise.resolve(
          refusal('That answer is for a call that is no longer waiting for one. Call the tool again.'),
        );
      }
      waiting.delete(requestState);
      clearTimeout(held.expiry);
      const answer = answerOf(inputResponses?.[held.key]);
      if (answer === undefined) {
        // Asked again, under a new state: the client sent no answer the server could read.
        const { expiry: _expiry, ...again } = held;
        return Promise.resolve(park(again));
      }
      held.answer(answer);
      return answerWith(workspaceId, name, held.call, signal);
    },

    close: () => {
      for (const { call, expiry } of waiting.values()) {
        clearTimeout(expiry);
        call.stop.abort();
      }
      waiting.clear();
    },
  };
}
