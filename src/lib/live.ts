import { EventEmitter } from "node:events";

/**
 * Tells open browser tabs that a chat changed, so they refetch at once instead of waiting for
 * the next poll. In-process only: fine for one server. Payloads carry no content, just which chat
 * and what kind of thing changed; the browser then asks the normal, permission-checked endpoints.
 */
export type LiveKind = "messages" | "calls";
export interface LiveEvent { c: number; k: LiveKind }

const bus = new EventEmitter();
bus.setMaxListeners(0);

export function changed(conversationId: number, kind: LiveKind): void {
  bus.emit("change", { c: conversationId, k: kind } satisfies LiveEvent);
}
export function onChange(fn: (e: LiveEvent) => void): () => void {
  bus.on("change", fn);
  return () => bus.off("change", fn);
}
