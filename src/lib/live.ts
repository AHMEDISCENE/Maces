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

/** Open Maces tabs per person: someone with a tab open counts as online. In-process, like the bus. */
const tabs = new Map<number, number>();
export function tabOpened(userId: number): void { tabs.set(userId, (tabs.get(userId) ?? 0) + 1); }
export function tabClosed(userId: number): void { const n = (tabs.get(userId) ?? 1) - 1; if (n > 0) tabs.set(userId, n); else tabs.delete(userId); }
export function hasMacesOpen(userId: number | null | undefined): boolean { return userId != null && (tabs.get(userId) ?? 0) > 0; }
