import { Link, useParams } from '@tanstack/react-router';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { ScrollHandle } from '@/components/header-content-footer';
import { LoadState } from '@/components/load-state';
import { PageLayout, titleColumn } from '@/components/page-layout';
import { Button } from '@/components/ui/button';
import { ArrowLeft, CircleQuestionMark, Monitor } from '@/components/ui/icons';
import { MS_PER_MINUTE } from '@/consts';
import { TASK_PAGE_DEFAULTS } from '@/defaults';
import { joinStats } from '@/lib/format';
import { useNow } from '@/lib/use-now';
import { cn } from '@/lib/utils';
import { RunSection } from '@/runs/run-section';
import { mergeLive } from '@/runs/timeline';
import { lastQuestion, StoryItemType, storyOf } from '@/tasks/conversation';
import { MessageBox } from '@/tasks/message-box';
import { PendingSteerBubble, StoredMessage } from '@/tasks/message-bubbles';
import { TaskActions } from '@/tasks/task-actions';
import { runnerLabel } from '@/tasks/task-list';
import { TaskStatusBadge } from '@/tasks/task-status-badge';
import { useTaskLive } from '@/tasks/use-task-live';
import { canAttach } from '@/terminal/attach-client';

// xterm is only needed once someone attaches.
const TerminalDialog = lazy(() =>
  import('@/terminal/terminal-dialog').then((module) => ({ default: module.TerminalDialog })),
);

/** How close to the end, in pixels, still counts as at it. */
const END_SLACK = 24;

/** One task: its conversation and every run's timeline in order, live, with the box that steers or continues it. */
export function TaskRoute() {
  const { slug, taskId } = useParams({ from: '/app/spaces/$slug/tasks/$taskId' });
  const live = useTaskLive(slug, taskId);
  const task = live.query.data?.task ?? null;
  const runs = task?.runs ?? [];
  const latest = runs.at(-1);
  const isRunning = task?.status === 'running' || task?.status === 'queued';
  const now = useNow(isRunning || latest?.harness === 'claude');
  const attachRun = runs.findLast((run) => run.harness === 'claude');
  const isAttachable = canAttach(latest, now, TASK_PAGE_DEFAULTS.attachWindowMinutes * MS_PER_MINUTE);
  const [isAttached, setAttached] = useState(false);

  const scrollRef = useRef<ScrollHandle>(null);
  const [isAtEnd, setAtEnd] = useState(true);
  const story = task === null ? [] : storyOf(task.messages, runs);
  const liveCount = [...live.liveByRun.values()].reduce((count, events) => count + events.length, 0);
  // Follows the newest line while the reader is at the end; leaves them be once they scroll up.
  useEffect(() => {
    void liveCount;
    void story.length;
    void live.pendingSteers.length;
    if (isAtEnd) {
      scrollRef.current?.scrollToEnd({ animated: false });
    }
  }, [liveCount, story.length, live.pendingSteers.length, isAtEnd]);

  const question = task?.status === 'needs_you' ? lastQuestion(task.messages) : null;
  return (
    <PageLayout
      width="prose"
      title={task?.title ?? 'Task'}
      loading={live.query.isPending}
      backSlot={
        <Button
          variant="ghost"
          size="xs"
          iconSlot={<ArrowLeft />}
          content={slug}
          linkSlot={<Link to="/spaces/$slug" params={{ slug }} />}
        />
      }
      description={
        task === null ? undefined : (
          <span className="flex flex-wrap items-center gap-2">
            <TaskStatusBadge status={task.status} />
            <span>
              {joinStats(runnerLabel(task), latest === undefined ? 'not picked up yet' : `on ${latest.workerName}`)}
            </span>
          </span>
        )
      }
      actionSlot={
        task === null ? undefined : (
          <span className="flex flex-wrap items-center gap-2">
            {isAttachable && attachRun !== undefined ? (
              <Button
                size="sm"
                variant="outline"
                iconSlot={<Monitor />}
                content="Attach"
                hint="Open its Claude Code terminal, live, to watch and type into."
                onClick={() => setAttached(true)}
              />
            ) : null}
            <TaskActions space={slug} taskId={task.id} status={task.status} />
          </span>
        )
      }
      headerBarSlot={
        question === null ? undefined : (
          <div className="border-warning/40 border-y bg-warning/10">
            <div className={cn(titleColumn('prose'), 'flex items-start gap-2 py-2 text-sm')}>
              <CircleQuestionMark className="mt-0.5 size-4 shrink-0" />
              <div className="min-w-0">
                <span className="font-medium">It needs you. </span>
                <span className="line-clamp-3">{question}</span>
              </div>
            </div>
          </div>
        )
      }
      scrollRef={scrollRef}
      onScroll={(position) => setAtEnd(position.offset + position.viewportHeight >= position.contentHeight - END_SLACK)}
      contentSlot={
        <>
          <LoadState query={live.query} what="the task" record={task} notFoundLabel="There is no such task." />
          {story.map((item) => {
            if (item.type === StoryItemType.Message) {
              return <StoredMessage key={item.key} message={item.message} />;
            }
            const number = runs.indexOf(item.run) + 1;
            return (
              <RunSection
                key={item.key}
                run={item.run}
                number={number}
                events={mergeLive(item.run.timeline, live.liveByRun.get(item.run.id) ?? [])}
                added={item.added}
                now={now}
              />
            );
          })}
          {live.pendingSteers.map((steer) => (
            <PendingSteerBubble key={steer.key} text={steer.text} />
          ))}
          {isAttached && attachRun !== undefined ? (
            <Suspense fallback={null}>
              <TerminalDialog runId={attachRun.id} open={isAttached} onOpenChange={setAttached} />
            </Suspense>
          ) : null}
        </>
      }
      footerSlot={
        task === null ? undefined : <MessageBox taskId={task.id} status={task.status} onSteered={live.addSteer} />
      }
    />
  );
}
