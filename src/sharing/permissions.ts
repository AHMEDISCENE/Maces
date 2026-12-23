import { CHAINS, coinKey, NATIVE, splitKey } from "../evm/chain.js";
/**
 * Who can see whose portfolio. This is the privacy core of Maces, kept as plain rules so it can be
 * tested exhaustively. Decisions (docs/PLAN.md):
 * - Nothing is shared until the owner approves a chat, one chat at a time.
 * - "Share with all" approves every chat, except excluded ones and groups over the large-group
 *   limit (50 by default), which still ask first.
 * - "Stop sharing" or "Not now" on a chat always wins over "share with all".
 * - Pause hides the owner from everyone, everywhere, until resumed.
 * - The viewer must be a current member of the chat in which they are looking.
 */

export interface SharingSettings {
  paused: boolean;
  shareWithAll: boolean;
  largeGroupLimit: number;
}

export const DEFAULT_SETTINGS: SharingSettings = { paused: false, shareWithAll: false, largeGroupLimit: 50 };

export type ShareDecision = "approved" | "not_now" | "stopped";

export interface ConversationFacts {
  id: number;
  memberCount: number;
}

export interface OwnerFacts {
  userId: number;
  settings: SharingSettings;
  /** The owner's decision for this chat, if any. */
  decision: ShareDecision | null;
  excluded: boolean;
  isMember: boolean;
}

export type Visibility =
  | { visible: true; via: "self" | "approved" | "share_with_all" }
  | { visible: false; why: "paused" | "not_member" | "viewer_not_member" | "stopped" | "not_now" | "excluded" | "large_group" | "not_approved" };

export function visibility(owner: OwnerFacts, viewerUserId: number, viewerIsMember: boolean, convo: ConversationFacts): Visibility {
  if (owner.userId === viewerUserId) return { visible: true, via: "self" };
  if (!viewerIsMember) return { visible: false, why: "viewer_not_member" };
  if (!owner.isMember) return { visible: false, why: "not_member" };
  if (owner.settings.paused) return { visible: false, why: "paused" };
  if (owner.decision === "stopped") return { visible: false, why: "stopped" };
  if (owner.decision === "approved") return { visible: true, via: "approved" };
  if (owner.decision === "not_now") return { visible: false, why: "not_now" };
  if (owner.settings.shareWithAll) {
    if (owner.excluded) return { visible: false, why: "excluded" };
    if (convo.memberCount > owner.settings.largeGroupLimit) return { visible: false, why: "large_group" };
    return { visible: true, via: "share_with_all" };
  }
  return { visible: false, why: "not_approved" };
}

/**
 * Should Maces ask the owner "Share your portfolio with this chat?" Ask when there is no decision yet
 * and share-with-all does not already cover the chat.
 */
export function needsApprovalPrompt(owner: OwnerFacts, convo: ConversationFacts): boolean {
  if (owner.decision !== null || !owner.isMember) return false;
  if (owner.settings.shareWithAll && !owner.excluded && convo.memberCount <= owner.settings.largeGroupLimit) return false;
  return true;
}

/** Token addresses to leave out for viewers in a given chat: hidden from everyone, or from this chat. */
export function hiddenFor(hidden: { tokenAddress: string; conversationId: number | null }[], conversationId: number): Set<string> {
  const keys = hidden.filter((h) => h.conversationId === null || h.conversationId === conversationId).map((h) => h.tokenAddress);
  // A chain's own coin is traded in its wrapped form: hiding ETH hides those trades too.
  return new Set(keys.flatMap((k) => { const c = splitKey(k); return c?.address === NATIVE ? [k, coinKey(c.network, CHAINS[c.network].wrapped)] : [k]; }));
}
