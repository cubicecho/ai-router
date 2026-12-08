/**
 * What the run host and a harness say to each other, whichever harness it is.
 */
import type { RunEventInput } from '@cubicecho/agent-core';
import type { RunFinish } from '../../protocol/worker.ts';

/** How a harness reports a run to the host. */
export interface HarnessReport {
  /**
   * Hears one of the run's events.
   *
   * @param event - The event, without the run id and sequence the app gives it.
   */
  event(event: RunEventInput): void;
  /**
   * Hears that the run is over. Called once.
   *
   * @param finish - How the harness said the run ended, or undefined when it ended without saying (it was stopped,
   * or its process died).
   * @param why - What happened, for a run that ended without a finish.
   */
  end(finish: RunFinish | undefined, why: string): void;
}

/** One run a harness is running. */
export interface HarnessRun {
  /**
   * Hands the run steering text.
   *
   * @param text - The text.
   */
  input(text: string): void;
  /** Stops the run's process. The run ends through {@link HarnessReport.end}, without a finish. */
  stop(): void;
}
