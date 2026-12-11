import { ActivityMethod, ActivityVia } from '../servers/vocabulary.ts';
import { type ActivityCall, type ActivityLog, type ActivityOutcome, answerOutcome } from './activity-log.ts';
import { routeName } from './namespace.ts';
import type { ServerTrials, Trial } from './server-trials.ts';
import { serverOfKey } from './session-handles.ts';
import type { WorkspaceOffer } from './workspace-tools.ts';

// Where a call passes to a server, recorded in its activity log: a workspace door's tool call, read, get and
// completion, and a try from the server's page. A name no server of the workspace is in front of reaches none, so it is
// not recorded.

/** The type of a completion's ref that names a prompt; the other kind names a resource template. */
const PROMPT_REF = 'ref/prompt';

/**
 * Records the calls a workspace's offer sends its servers, each on the log of the server it reached.
 *
 * @param offer - The workspace's offer for one request.
 * @param log - The activity log.
 * @param workspace - The workspace's slug.
 * @returns A copy of the offer whose calls are recorded.
 */
export function recordOffer(offer: WorkspaceOffer, log: ActivityLog, workspace: string): WorkspaceOffer {
  /**
   * Runs a call, recording it when its name reaches one of the workspace's servers.
   *
   * @param full - The namespaced name or URI.
   * @param method - The call's method.
   * @param paramsOf - What the server is asked, given its own name for the target.
   * @param run - The call.
   * @returns What it answered.
   */
  const tracked = <T>(
    full: string,
    method: ActivityMethod,
    paramsOf: (target: string) => unknown,
    run: () => Promise<T>,
  ): Promise<T> => {
    const routed = routeName(full, offer.servers);
    if (routed === undefined) {
      return run();
    }
    const call: ActivityCall = {
      via: ActivityVia.Workspace,
      workspace,
      method,
      target: routed.name,
      params: paramsOf(routed.name),
    };
    // A link's own instance records on its server's log.
    return log.track(serverOfKey(routed.server.id), call, run);
  };

  const callTool: WorkspaceOffer['callTool'] = (name, args, signal, onElicit, client) =>
    tracked(
      name,
      ActivityMethod.ToolsCall,
      (target) => ({ name: target, arguments: args }),
      () => offer.callTool(name, args, signal, onElicit, client),
    );
  const getPrompt: WorkspaceOffer['getPrompt'] = (name, args, signal) =>
    tracked(
      name,
      ActivityMethod.PromptsGet,
      (target) => ({ name: target, arguments: args }),
      () => offer.getPrompt(name, args, signal),
    );
  const readResource: WorkspaceOffer['readResource'] = (uri, signal) =>
    tracked(
      uri,
      ActivityMethod.ResourcesRead,
      (target) => ({ uri: target }),
      () => offer.readResource(uri, signal),
    );
  const complete: WorkspaceOffer['complete'] = (params, signal) => {
    const { ref } = params;
    const isPrompt = ref.type === PROMPT_REF;
    return tracked(
      isPrompt ? ref.name : ref.uri,
      ActivityMethod.CompletionComplete,
      (target) => ({ ...params, ref: isPrompt ? { ...ref, name: target } : { ...ref, uri: target } }),
      () => offer.complete(params, signal),
    );
  };
  return { ...offer, callTool, getPrompt, readResource, complete };
}

/**
 * Tells a try's outcome: its error, or its result judged as a server's answer.
 *
 * @param method - The try's method.
 * @returns The judge of its answer.
 */
function trialOutcome(method: ActivityMethod): (trial: Trial) => ActivityOutcome {
  return (trial) =>
    trial.error === null ? answerOutcome(method, trial.result) : { ok: false, result: null, error: trial.error };
}

/**
 * Records the tries made from a server's page on its log. Listing what it offers is not a call, so it isn't recorded.
 *
 * @param trials - The trials.
 * @param log - The activity log.
 * @returns Trials whose tries are recorded.
 */
export function recordTrials(trials: ServerTrials, log: ActivityLog): ServerTrials {
  /**
   * Runs a try and records it.
   *
   * @param serverId - The server tried.
   * @param method - The try's method.
   * @param target - The tool's or prompt's name, or the resource's URI.
   * @param params - What the server is asked.
   * @param run - The try.
   * @returns What it answered.
   */
  const tracked = (
    serverId: string,
    method: ActivityMethod,
    target: string,
    params: unknown,
    run: () => Promise<Trial>,
  ): Promise<Trial> =>
    log.track(serverId, { via: ActivityVia.Try, workspace: null, method, target, params }, run, trialOutcome(method));

  return {
    offerOf: (server) => trials.offerOf(server),
    callTool: (server, name, args) =>
      tracked(server.id, ActivityMethod.ToolsCall, name, { name, arguments: args }, () =>
        trials.callTool(server, name, args),
      ),
    readResource: (server, uri) =>
      tracked(server.id, ActivityMethod.ResourcesRead, uri, { uri }, () => trials.readResource(server, uri)),
    getPrompt: (server, name, args) =>
      tracked(server.id, ActivityMethod.PromptsGet, name, { name, arguments: args }, () =>
        trials.getPrompt(server, name, args),
      ),
  };
}
