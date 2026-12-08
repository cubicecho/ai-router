/**
 * The worker program: reads its config from the environment, starts, and stops cleanly on SIGTERM or SIGINT.
 */
import { readWorkerConfig, WorkerConfigError } from './config.ts';
import { startWorker } from './worker.ts';

/** What the program exits with when its environment is set wrong. */
const EXIT_CONFIG = 78;

let config: ReturnType<typeof readWorkerConfig>;
try {
  config = readWorkerConfig(process.env);
} catch (error) {
  if (error instanceof WorkerConfigError) {
    console.error(`[ai-router-worker] ${error.message}`);
    process.exit(EXIT_CONFIG);
  }
  throw error;
}

const harnesses = config.harnesses.map((harness) => harness.name).join(', ');
console.log(`[ai-router-worker] ${config.name} on ${config.machine}: ${harnesses}, up to ${config.maxRuns} at once`);
const worker = startWorker(config);

let isStopping = false;
const stop = (signal: NodeJS.Signals): void => {
  if (isStopping) {
    return;
  }
  isStopping = true;
  console.log(`[ai-router-worker] ${signal}: stopping`);
  void worker.stop().finally(() => process.exit(0));
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
