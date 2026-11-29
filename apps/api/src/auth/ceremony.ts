import type { CeremonyStart } from '@defigents/api-contract';
import { InvalidFlowError } from '../errors.ts';
import { randomToken } from './crypto.ts';
import type { Flow, FlowStore } from './flows.ts';
import type { Ceremony } from './webauthn.ts';

/** A WebAuthn ceremony must be completed within this time. */
export const FLOW_TTL_SECONDS = 300;

type FlowOf<K extends Flow['kind']> = Extract<Flow, { kind: K }>;

function isFlowOfKind<K extends Flow['kind']>(flow: Flow | undefined, kind: K): flow is FlowOf<K> {
  return flow?.kind === kind;
}

/** Stores the ceremony state and returns what the browser needs to continue. */
export async function startCeremony(flows: FlowStore, ceremony: Ceremony, flow: Flow): Promise<CeremonyStart> {
  const flowId = randomToken(24);
  await flows.save(flowId, flow, FLOW_TTL_SECONDS);
  return { flowId, options: ceremony.options };
}

/** Consumes a ceremony of the expected kind (single use); anything else is an invalid flow. */
export async function takeCeremony<K extends Flow['kind']>(
  flows: FlowStore,
  flowId: string,
  kind: K,
): Promise<FlowOf<K>> {
  const flow = await flows.take(flowId);
  if (!isFlowOfKind(flow, kind)) throw new InvalidFlowError();
  return flow;
}

/** Ceremonies started inside a session can only be completed by the same session. */
export function assertSameSession(
  flow: { userId: string; sessionId: string },
  sessionId: string,
  userId: string,
): void {
  if (flow.sessionId !== sessionId || flow.userId !== userId) throw new InvalidFlowError();
}
