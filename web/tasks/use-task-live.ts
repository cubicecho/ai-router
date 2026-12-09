import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RunEventAddedDocument,
  type RunEventAddedSubscription,
  TaskChangedDocument,
  TaskPageDocument,
  type TaskPageQuery,
} from '@/__generated__/graphql';
import { TASK_PAGE_DEFAULTS } from '@/defaults';
import { request } from '@/lib/gql';
import { LiveState, useSubscription } from '@/lib/use-subscription';
import { EventKind } from '@/runs/timeline';
import { type PendingSteer, settleSteers } from './conversation';
import { TASKS_QUERY_KEYS } from './query-keys';

/** A run event as it arrives live. */
export type LiveRunEvent = RunEventAddedSubscription['runEventAdded'];

/** What following a task gives its page. */
export interface TaskLive {
  /** The task as last read: its status, conversation and runs with their events. */
  query: ReturnType<typeof useQuery<TaskPageQuery>>;
  /** Events that arrived since it was read, by run. */
  liveByRun: ReadonlyMap<string, readonly LiveRunEvent[]>;
  /** Steers sent to the running task that it has not said it took. */
  pendingSteers: readonly PendingSteer[];
  /** Draws a steer until the run takes it. */
  addSteer: (text: string) => void;
  /** Whether both streams are open. */
  isLive: boolean;
}

/**
 * Reads a task and follows it: `runEventAdded` for its runs' events as they happen, and `taskChanged` on its space
 * for its status. A change of status, or an event of a run not read yet, reads the task again.
 *
 * @param space - The task's space.
 * @param taskId - The task.
 * @returns The task, what arrived since, and the steers still waiting.
 *
 * @remarks
 * Events arrive once per streamed token, so they are gathered and handed to React once a frame.
 */
export function useTaskLive(space: string, taskId: string): TaskLive {
  const queryClient = useQueryClient();
  const key = TASKS_QUERY_KEYS.one(taskId);
  const query = useQuery({
    queryKey: key,
    queryFn: () =>
      request(TaskPageDocument, {
        id: taskId,
        messageLimit: TASK_PAGE_DEFAULTS.messageLimit,
        runLimit: TASK_PAGE_DEFAULTS.runLimit,
      }),
  });
  const [liveByRun, setLiveByRun] = useState<ReadonlyMap<string, readonly LiveRunEvent[]>>(() => new Map());
  const [pendingSteers, setPendingSteers] = useState<readonly PendingSteer[]>([]);
  const nextSteer = useRef(0);
  const knownRuns = useRef<ReadonlySet<string>>(new Set());
  knownRuns.current = new Set(query.data?.task?.runs.map((run) => run.id) ?? []);
  const askedFor = useRef<ReadonlySet<string>>(new Set());
  const pending = useRef<LiveRunEvent[]>([]);
  const frame = useRef<number | null>(null);

  const reread = useCallback(() => void queryClient.invalidateQueries({ queryKey: key }), [queryClient, key]);

  const flush = useCallback(() => {
    frame.current = null;
    const arrived = pending.current;
    pending.current = [];
    setLiveByRun((held) => {
      const next = new Map(held);
      for (const event of arrived) {
        next.set(event.runId, [...(next.get(event.runId) ?? []), event]);
      }
      return next;
    });
    const inputs = arrived.filter((event) => event.kind === EventKind.Input).map((event) => textOf(event.data));
    if (inputs.length > 0) {
      setPendingSteers((held) => settleSteers(held, inputs));
    }
    // A run not read yet started: read the task once for it, not once per token it streams.
    const unread = arrived.filter((event) => !knownRuns.current.has(event.runId) && !askedFor.current.has(event.runId));
    if (unread.length > 0) {
      askedFor.current = new Set([...askedFor.current, ...unread.map((event) => event.runId)]);
      reread();
    }
  }, [reread]);

  useEffect(
    () => () => {
      if (frame.current !== null) {
        cancelAnimationFrame(frame.current);
      }
    },
    [],
  );

  const events = useSubscription(
    RunEventAddedDocument,
    { taskId },
    {
      onNext: ({ runEventAdded }) => {
        pending.current.push(runEventAdded);
        frame.current ??= requestAnimationFrame(flush);
      },
      onOpen: reread,
    },
  );
  const changes = useSubscription(
    TaskChangedDocument,
    { space },
    {
      onNext: ({ taskChanged }) => {
        if (taskChanged.id === taskId) {
          reread();
        }
      },
      onOpen: reread,
    },
  );

  // A task that is no longer running took or dropped every steer: its finish stored what it took.
  const status = query.data?.task?.status;
  useEffect(() => {
    if (status !== undefined && status !== 'running') {
      setPendingSteers([]);
    }
  }, [status]);

  const addSteer = useCallback((text: string) => {
    nextSteer.current += 1;
    const steer = { key: nextSteer.current, text };
    setPendingSteers((held) => [...held, steer]);
  }, []);

  return {
    query,
    liveByRun,
    pendingSteers,
    addSteer,
    isLive: events === LiveState.Live && changes === LiveState.Live,
  };
}

/**
 * The text of an event's data.
 *
 * @param data - The event's data.
 * @returns Its `text`, or an empty string.
 */
function textOf(data: unknown): string {
  return typeof data === 'object' && data !== null && 'text' in data && typeof data.text === 'string' ? data.text : '';
}
