import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { joinHistory, mergeIntoNewest, runsNotRead } from './history';
import { TASKS_QUERY_KEYS } from './query-keys';

/** A run event as it arrives live. */
export type LiveRunEvent = RunEventAddedSubscription['runEventAdded'];

/** The task as the page reads it. */
export type LoadedTask = NonNullable<TaskPageQuery['task']>;
/** A run of the task's history. */
export type HistoryRun = LoadedTask['history']['runs'][number];
/** A message of the task's history. */
export type HistoryMessage = LoadedTask['history']['messages'][number];

/** What following a task gives its page. */
export interface TaskLive {
  /** The pages of the task's history, newest first, as read. */
  query: ReturnType<typeof useTaskPages>;
  /** The task as its newest page read it; null until then, or when there is no such task. */
  task: LoadedTask | null;
  /** The runs read, oldest first, each with what arrived live since. */
  runs: readonly HistoryRun[];
  /** The messages read, by seq. */
  messages: readonly HistoryMessage[];
  /** How many runs the task has, read or not. */
  runCount: number;
  /** Steers sent to the running task that it has not said it took. */
  pendingSteers: readonly PendingSteer[];
  /** Draws a steer until the run takes it. */
  addSteer: (text: string) => void;
  /** Whether both streams are open. */
  isLive: boolean;
}

/**
 * Reads a task's history a page at a time, newest first.
 *
 * @param taskId - The task.
 * @returns The infinite query.
 */
function useTaskPages(taskId: string) {
  return useInfiniteQuery({
    queryKey: TASKS_QUERY_KEYS.one(taskId),
    queryFn: ({ pageParam }) =>
      request(TaskPageDocument, { id: taskId, before: pageParam, runsPerPage: TASK_PAGE_DEFAULTS.runsPerPage }),
    initialPageParam: null as string | null,
    getNextPageParam: (newest) => newest.task?.history.before ?? null,
  });
}

/**
 * Reads a task and follows it: `runEventAdded` for its runs' events as they happen, and `taskChanged` on its workspace
 * for its status. A change of status, or an event of a run the newest page doesn't have, reads the task again.
 *
 * @param workspace - The task's workspace.
 * @param taskId - The task.
 * @returns The task, its history read so far with what arrived since, and the steers still waiting.
 *
 * @remarks
 * Events arrive once per streamed token, so they are gathered and handed to React once a frame. They are kept apart
 * from the pages and joined to the newest when drawn, so a read that answers after an event arrived can't drop it.
 * Reading again reads every page loaded, so the cursors that join them stay true when a new run has started.
 */
export function useTaskLive(workspace: string, taskId: string): TaskLive {
  const queryClient = useQueryClient();
  const key = TASKS_QUERY_KEYS.one(taskId);
  const query = useTaskPages(taskId);
  const [liveByRun, setLiveByRun] = useState<ReadonlyMap<string, readonly LiveRunEvent[]>>(() => new Map());
  const [pendingSteers, setPendingSteers] = useState<readonly PendingSteer[]>([]);
  const nextSteer = useRef(0);
  const newestRuns = useRef<readonly { id: string }[]>([]);
  newestRuns.current = query.data?.pages[0]?.task?.history.runs ?? [];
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
    const unread = runsNotRead(
      newestRuns.current,
      arrived.map((event) => event.runId),
    ).filter((runId) => !askedFor.current.has(runId));
    if (unread.length > 0) {
      askedFor.current = new Set([...askedFor.current, ...unread]);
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
    { workspace },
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
  const task = query.data?.pages[0]?.task ?? null;
  const status = task?.status;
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

  const pages = query.data?.pages;
  const { runs, messages } = useMemo(() => {
    const histories = (pages ?? []).flatMap((page) => (page.task === null ? [] : [page.task.history]));
    return joinHistory(mergeIntoNewest(histories, liveByRun));
  }, [pages, liveByRun]);

  return {
    query,
    task,
    runs,
    messages,
    runCount: task?.runsAggregate.count ?? 0,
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
