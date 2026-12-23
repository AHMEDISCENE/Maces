import { picFor } from "../lib/pics.js";
import { splitKey } from "../evm/chain.js";
import type { Db } from "../db/pool.js";
import type { PortfolioView } from "../portfolio/engine.js";
import type { WalletSync, WalletRef } from "../trades/sync.js";
import { DEFAULT_SETTINGS, hiddenFor, needsApprovalPrompt, visibility, type OwnerFacts, type ShareDecision, type SharingSettings, type Visibility } from "./permissions.js";

export interface FullSettings extends SharingSettings {
  postTrades: boolean;
  postPriceAlerts: boolean;
  postCalls: boolean;
}

export interface ConversationRow {
  id: number;
  kind: "group" | "direct";
  title: string | null;
  memberCount: number;
  externalId: string;
}

export interface MemberRow {
  memberKey: string;
  displayName: string | null;
  userId: number | null; // null = not on Maces yet
  /** Their picture: Maces avatar, else WhatsApp picture (only when asked for a viewer). */
  pic?: string | null;
}

/** Prices older than this are refreshed when a portfolio is opened: before the 5 minutes at which the risk check calls a price old. */
const FRESH_MS = 4 * 60_000;

export class SharingService {
  constructor(
    private readonly db: Db,
    private readonly sync: WalletSync,
  ) {}

  async settings(userId: number): Promise<FullSettings> {
    const { rows } = await this.db.query(
      `SELECT paused, share_with_all, large_group_limit, post_trades, post_price_alerts, post_calls
       FROM sharing_settings WHERE user_id = $1`,
      [userId],
    );
    const r = rows[0];
    if (!r) return { ...DEFAULT_SETTINGS, postTrades: false, postPriceAlerts: false, postCalls: false };
    return {
      paused: r.paused, shareWithAll: r.share_with_all, largeGroupLimit: r.large_group_limit,
      postTrades: r.post_trades, postPriceAlerts: r.post_price_alerts, postCalls: r.post_calls,
    };
  }

  async updateSettings(userId: number, patch: Partial<FullSettings>): Promise<FullSettings> {
    const next = { ...(await this.settings(userId)), ...patch };
    await this.db.query(
      `INSERT INTO sharing_settings (user_id, paused, share_with_all, large_group_limit, post_trades, post_price_alerts, post_calls, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7, now())
       ON CONFLICT (user_id) DO UPDATE SET paused=$2, share_with_all=$3, large_group_limit=$4, post_trades=$5,
         post_price_alerts=$6, post_calls=$7, updated_at=now()`,
      [userId, next.paused, next.shareWithAll, next.largeGroupLimit, next.postTrades, next.postPriceAlerts, next.postCalls],
    );
    return next;
  }

  async decide(userId: number, conversationId: number, status: ShareDecision): Promise<void> {
    await this.db.query(
      `INSERT INTO shares (user_id, conversation_id, status) VALUES ($1,$2,$3)
       ON CONFLICT (user_id, conversation_id) DO UPDATE SET status = EXCLUDED.status, decided_at = now()`,
      [userId, conversationId, status],
    );
  }

  async setExcluded(userId: number, conversationId: number, excluded: boolean): Promise<void> {
    if (excluded) {
      await this.db.query("INSERT INTO sharing_exclusions (user_id, conversation_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [userId, conversationId]);
    } else {
      await this.db.query("DELETE FROM sharing_exclusions WHERE user_id = $1 AND conversation_id = $2", [userId, conversationId]);
    }
  }

  async hideToken(userId: number, tokenAddress: string, conversationId: number | null): Promise<void> {
    await this.db.query(
      `INSERT INTO hidden_tokens (user_id, network, token_address, conversation_id) VALUES ($1,$4,$2,$3)
       ON CONFLICT (user_id, network, token_address, COALESCE(conversation_id, 0)) DO NOTHING`,
      [userId, tokenAddress, conversationId, splitKey(tokenAddress)?.network ?? "solana"],
    );
  }

  async unhideToken(userId: number, tokenAddress: string, conversationId: number | null): Promise<void> {
    await this.db.query(
      "DELETE FROM hidden_tokens WHERE user_id = $1 AND token_address = $2 AND conversation_id IS NOT DISTINCT FROM $3",
      [userId, tokenAddress, conversationId],
    );
  }

  async hiddenTokens(userId: number): Promise<{ tokenAddress: string; conversationId: number | null }[]> {
    const { rows } = await this.db.query(
      "SELECT token_address, conversation_id::int AS conversation_id FROM hidden_tokens WHERE user_id = $1 ORDER BY id",
      [userId],
    );
    return rows.map((r) => ({ tokenAddress: r.token_address, conversationId: r.conversation_id }));
  }

  async conversation(conversationId: number): Promise<ConversationRow | null> {
    const { rows } = await this.db.query(
      "SELECT id::int AS id, kind, title, member_count, external_id FROM conversations WHERE id = $1",
      [conversationId],
    );
    const r = rows[0];
    return r ? { id: r.id, kind: r.kind, title: r.title, memberCount: r.member_count, externalId: r.external_id } : null;
  }

  /**
   * Members of a chat, matched to Maces users by phone ID or private LID. With a viewer, names
   * are what that viewer saved them as in their phone, and each member gets a picture.
   */
  async members(conversationId: number, viewerId?: number): Promise<MemberRow[]> {
    const { rows } = await this.db.query(
      `SELECT m.member_key, ${viewerId != null ? "COALESCE(contact_name($2, m.pn_jid, m.lid_jid), m.display_name)" : "m.display_name"} AS display_name,
              ci.user_id::int AS user_id, m.pn_jid, m.lid_jid, u.avatar
       FROM conversation_members m
       LEFT JOIN chat_identities ci ON TRUE
         AND ((m.pn_jid IS NOT NULL AND ci.pn_jid = m.pn_jid) OR (m.lid_jid IS NOT NULL AND ci.lid_jid = m.lid_jid))
       LEFT JOIN users u ON u.id = ci.user_id
       WHERE m.conversation_id = $1 ORDER BY 2 NULLS LAST, m.member_key`,
      viewerId != null ? [conversationId, viewerId] : [conversationId],
    );
    return rows.map((r) => ({
      memberKey: r.member_key, displayName: r.display_name, userId: r.user_id,
      ...(viewerId != null ? { pic: picFor(r.avatar, r.pn_jid ?? r.lid_jid) } : {}),
    }));
  }

  async isMember(userId: number, conversationId: number): Promise<boolean> {
    return (await this.members(conversationId)).some((m) => m.userId === userId);
  }

  async ownerFacts(ownerId: number, conversationId: number, members?: MemberRow[]): Promise<OwnerFacts> {
    const [settings, decision, excluded] = await Promise.all([
      this.settings(ownerId),
      this.db.query<{ status: ShareDecision }>("SELECT status FROM shares WHERE user_id = $1 AND conversation_id = $2", [ownerId, conversationId]),
      this.db.query("SELECT 1 FROM sharing_exclusions WHERE user_id = $1 AND conversation_id = $2", [ownerId, conversationId]),
    ]);
    const list = members ?? (await this.members(conversationId));
    return {
      userId: ownerId,
      settings,
      decision: decision.rows[0]?.status ?? null,
      excluded: excluded.rows.length > 0,
      isMember: list.some((m) => m.userId === ownerId),
    };
  }

  /** The wallets that make up someone's portfolio: every linked wallet they have not switched off. */
  async activeWallets(userId: number): Promise<WalletRef[]> {
    const { rows } = await this.db.query<WalletRef>(
      "SELECT id::int AS id, address, network FROM wallets WHERE user_id = $1 AND enabled ORDER BY id",
      [userId],
    );
    return rows;
  }

  /**
   * What `viewerId` may see of `ownerId`'s portfolio inside one chat. Hidden tokens are removed
   * before any number is calculated. The owner sees everything.
   */
  async portfolioFor(viewerId: number, ownerId: number, conversationId: number): Promise<{ vis: Visibility; portfolio: PortfolioView | null; wallets?: WalletRef[]; exclude?: Set<string> }> {
    const convo = await this.conversation(conversationId);
    if (!convo) return { vis: { visible: false, why: "not_member" }, portfolio: null };
    const members = await this.members(conversationId);
    const owner = await this.ownerFacts(ownerId, conversationId, members);
    const vis = visibility(owner, viewerId, members.some((m) => m.userId === viewerId), { id: convo.id, memberCount: convo.memberCount });
    if (!vis.visible) return { vis, portfolio: null };
    const wallets = await this.activeWallets(ownerId);
    if (!wallets.length) return { vis, portfolio: null };
    const exclude = viewerId === ownerId ? new Set<string>() : hiddenFor(await this.hiddenTokens(ownerId), conversationId);
    let portfolio = await this.sync.portfolioMany(wallets, { exclude });
    // Old prices: refresh them, waiting up to 5 seconds; a slower refresh shows on the next open.
    if (portfolio && Date.now() - new Date(portfolio.fetchedAt).getTime() > FRESH_MS) {
      let done = false;
      await Promise.race([Promise.all(wallets.map((w) => this.sync.refreshIfStale(w, portfolio!.fetchedAt, 60_000))).then(() => { done = true; }), new Promise((r) => setTimeout(r, 5000).unref?.())]);
      if (done) portfolio = (await this.sync.portfolioMany(wallets, { exclude })) ?? portfolio;
    }
    // Friends never see wallet addresses.
    if (portfolio && viewerId !== ownerId) portfolio.walletAddress = "";
    return { vis, portfolio, wallets, exclude };
  }

  /** Your own portfolio across your switched-on wallets, outside any chat (general Overview). */
  async myPortfolio(userId: number): Promise<PortfolioView | null> {
    const wallets = await this.activeWallets(userId);
    if (!wallets.length) return null;
    let portfolio = await this.sync.portfolioMany(wallets, { exclude: new Set<string>() });
    if (portfolio && Date.now() - new Date(portfolio.fetchedAt).getTime() > FRESH_MS) {
      let done = false;
      await Promise.race([Promise.all(wallets.map((w) => this.sync.refreshIfStale(w, portfolio!.fetchedAt, 60_000))).then(() => { done = true; }), new Promise((r) => setTimeout(r, 5000).unref?.())]);
      if (done) portfolio = (await this.sync.portfolioMany(wallets, { exclude: new Set<string>() })) ?? portfolio;
    }
    return portfolio;
  }

  /** Per-token P&L stats for an owner's wallet, with that viewer's hidden tokens already left out. */
  pnlStats(wallets: WalletRef[], exclude: Set<string>) {
    return this.sync.pnlStatsMany(wallets, exclude);
  }

  /** Whether other members of this chat can see this person's portfolio (approved, or share with all). */
  async sharesHere(userId: number, conversationId: number): Promise<boolean> {
    const convo = await this.conversation(conversationId);
    if (!convo) return false;
    return visibility(await this.ownerFacts(userId, conversationId), -1, true, { id: convo.id, memberCount: convo.memberCount }).visible;
  }
  /** A friend asked: a soft "Not now" is cleared so the share question shows again. "Stop" is never undone. */
  async reask(userId: number, conversationId: number): Promise<"asked" | "stopped" | "already"> {
    const { rows } = await this.db.query<{ status: ShareDecision }>("SELECT status FROM shares WHERE user_id = $1 AND conversation_id = $2", [userId, conversationId]);
    const st = rows[0]?.status;
    if (st === "stopped") return "stopped";
    if (await this.sharesHere(userId, conversationId)) return "already";
    if (st === "not_now") await this.db.query("DELETE FROM shares WHERE user_id = $1 AND conversation_id = $2", [userId, conversationId]);
    return "asked";
  }
  async needsPrompt(userId: number, conversationId: number): Promise<boolean> {
    const convo = await this.conversation(conversationId);
    if (!convo) return false;
    return needsApprovalPrompt(await this.ownerFacts(userId, conversationId), { id: convo.id, memberCount: convo.memberCount });
  }
}
