import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import type { Db } from "../db/pool.js";

const pump = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
type Event = { wallet: string; signature: string; at: number; slot: number } &
  ({ kind: "launch" | "sale"; mint: string } | { kind: "withdraw"; pool: string } | { kind: "in" | "out"; other: string; lamports: number });
export type Trace = { developer: string; checkedAt: number; reviewed: number; limited: boolean; sources?: string[]; events: Event[] };

function valid(key: unknown): key is string {
  try { return typeof key === "string" && new PublicKey(key).toBase58() === key; }
  catch { return false; }
}

// Pump create and create_v2 encode the creator after three Borsh strings.
// The fee payer or first buyer may be a different account.
function creatorOf(ix: any) {
  if (ix.programId !== pump || !valid(ix.accounts?.[0]) || typeof ix.data !== "string") return;
  try {
    const bytes = Buffer.from(bs58.decode(ix.data));
    if (!["181ec828051c0777", "d6904cec5f8b31b4"].includes(bytes.subarray(0,8).toString("hex"))) return;
    let offset = 8;
    for (let i = 0; i < 3; i++) offset += 4 + bytes.readUInt32LE(offset);
    if (offset + 32 <= bytes.length) return bs58.encode(bytes.subarray(offset, offset + 32));
  } catch { return; }
}

export function parseEvidence(tx: any, wallet: string, mint: string): Event[] {
  const msg = tx?.transaction?.message;
  const signature = tx?.transaction?.signatures?.[0];
  if (tx?.meta?.err !== null || !msg || !Number.isInteger(tx.blockTime) || !Number.isInteger(tx.slot) ||
      !Array.isArray(msg.accountKeys) || !Array.isArray(msg.instructions) || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)) return [];
  const base = { wallet, signature, at: tx.blockTime * 1000, slot: tx.slot };
  const events: Event[] = [];
  const inner = tx.meta.innerInstructions?.flatMap((v: any) => v.instructions) ?? [];
  // Successful program calls only. A withdrawal may be routine LP management.
  const signed = msg.accountKeys.some((a: any) => a.pubkey === wallet && a.signer === true);
  for (const ix of [...msg.instructions, ...inner]) {
    if (signed && typeof ix.data === "string" && Array.isArray(ix.accounts)) {
      if(!/^[1-9A-HJ-NP-Za-km-z]+$/.test(ix.data))continue;
      const tag = Buffer.from(bs58.decode(ix.data)).subarray(0,8).toString("hex");
      if (ix.programId === pump && tag === "33e685a4017f83ad" && ix.accounts[6] === wallet && valid(ix.accounts[2]))
        events.push({ ...base, kind: "sale", mint: ix.accounts[2] });
      if (ix.programId === "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C" && tag === "b712469c946da122" &&
          ix.accounts[0] === wallet && valid(ix.accounts[2])) events.push({ ...base, kind: "withdraw", pool: ix.accounts[2] });
    }
    if (creatorOf(ix) === wallet && ix.accounts[0] !== mint) events.push({ ...base, kind: "launch", mint: ix.accounts[0] });
  }
  // Exclude swaps, tips embedded in trades, account creation and program transfers.
  const actions = msg.instructions.filter((ix: any) => ix.programId !== "ComputeBudget111111111111111111111111111111");
  if (actions.length !== 1 || actions[0].programId !== "11111111111111111111111111111111" ||
      actions[0].parsed?.type !== "transfer") return events;
  const { source, destination, lamports } = actions[0].parsed.info ?? {};
  if (source === destination || !valid(source) || !valid(destination) || !Number.isSafeInteger(lamports) || lamports <= 0 ||
      !msg.accountKeys.some((a: any) => a.pubkey === source && a.signer === true)) return events;
  if (source === wallet) events.push({ ...base, kind: "out", other: destination, lamports });
  if (destination === wallet) events.push({ ...base, kind: "in", other: source, lamports });
  return events;
}

// Reconstruct only the chain actually sampled. A transfer is evidence of a
// payment, never evidence that the same person controls the two accounts.
export function fundingPath(report: Trace) {
  const seen = new Set([report.developer]);
  const path = [];
  let recipient = report.developer;
  let before = Infinity;
  for (const source of report.sources ?? []) {
    const edge = report.events.find(e => e.kind === "in" && e.wallet === recipient &&
      e.signature === source && e.slot < before);
    if (edge?.kind !== "in" || seen.has(edge.other)) break;
    const sender = edge.other;
    seen.add(sender);
    const prior = report.events.filter(e => e.wallet === sender && e.slot < edge.slot);
    const launches = prior.flatMap(e => e.kind === "launch" ? [{ mint:e.mint, signature:e.signature }] : []);
    const payments = new Set(report.events.filter(e => e.kind === "in" && e.wallet === recipient &&
      e.other === sender && e.slot < before).map(e => e.signature)).size;
    const returned = report.events.find(e => e.kind === "out" && e.wallet === recipient &&
      e.other === sender && e.slot > edge.slot && e.slot < before);
    path.push({ sender, recipient, signature:edge.signature, lamports:edge.lamports, at:edge.at,
      payments, returnSignature:returned?.signature, launches });
    before = edge.slot;
    recipient = sender;
  }
  return path.reverse();
}

type Rpc = (method: string, params: unknown[]) => Promise<any>;
export async function trace(mint: string, developer: string, rpc: Rpc): Promise<Trace> {
  const report: Trace = { developer, checkedAt: Date.now(), reviewed: 0, limited: false, events: [] };
  const visited = new Set<string>();
  let wallet = developer, beforeSlot = Infinity;
  try {
    for (let hop = 0; hop < 3 && !visited.has(wallet); hop++) {
      visited.add(wallet);
      const rows = await rpc("getSignaturesForAddress", [wallet, { limit: 1000, commitment: "finalized" }]);
      if (!Array.isArray(rows)) throw Error("History unavailable");
      const busy = rows.length >= 1000;
      const eligible = rows.filter(r => r.err === null && Number.isSafeInteger(r.slot) && r.slot < beforeSlot);
      // Cover the middle of sparse histories as well as recent and early transfers.
      const middle = eligible.length>8 ? [eligible[Math.floor(eligible.length/2)]] : [];
      // Sample oldest and newest successful activity. Never chase a busy intermediary.
      const sample = [...new Set([...eligible.slice(-4).reverse(), ...eligible.slice(0,4), ...middle])];
      if (busy || eligible.length > sample.length) report.limited = true;
      if (busy && hop > 0) break;
      const events: Event[] = [];
      for (const row of sample) {
        let tx;
        try { tx = await rpc("getTransaction", [row.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "finalized" }]); }
        catch (error) {
          report.limited=true;
          if (error instanceof Error && error.message==="Trace budget reached") return report;
          continue;
        }
        if (!tx || tx.slot!==row.slot || tx.transaction?.signatures?.[0] !== row.signature) { report.limited = true; continue; }
        report.reviewed++;
        const parsed = parseEvidence(tx, wallet, mint);
        report.events.push(...parsed);
        events.push(...parsed);
      }

      // Ignore dust and account housekeeping before the earliest material transfer.
      const incoming = events.sort((a,b) => a.slot - b.slot).find(e => e.kind === "in" && e.lamports >= 10000000 &&
        !visited.has(e.other) && PublicKey.isOnCurve(e.other));
      if (busy || incoming?.kind !== "in" || hop === 2) break;
      (report.sources ??= []).push(incoming.signature);
      beforeSlot = incoming.slot;
      wallet = incoming.other;
    }
  } catch { report.limited = true; }
  return report;
}

export class TraceCache {
  private running = new Map<string, Promise<Trace>>();
  private calls: number[] = [];
  private day = "";
  private used = 0;
  async get(db: Db, url: string, mint: string, developer: string) {
    const key = mint + ":" + developer;
    const hit = this.running.get(key);
    if (hit) return hit;
    const task = this.load(db, url, mint, developer).finally(() => this.running.delete(key));
    this.running.set(key, task);
    return task;
  }
  private async load(db: Db, url: string, mint: string, developer: string) {
    const cached = await db.query<{evidence: Trace}>(`SELECT evidence FROM market_traces WHERE mint=$1 AND developer=$2
      AND checked_at > now()-CASE WHEN evidence->>'limited'='true' THEN interval '30 minutes' ELSE interval '6 hours' END`, [mint, developer]);
    if (cached.rows[0]) return cached.rows[0].evidence;
    const deadline = Date.now() + 12000;
    const result = await trace(mint, developer, async (method, params) => {
      // Per server, reserve capacity for the normal trading and wallet paths.
      const now = Date.now();
      const day = new Date(now).toISOString().slice(0,10);
      if (day !== this.day) { this.day = day; this.used = 0; }
      this.calls = this.calls.filter(t => now - t < 1000);
      if (now >= deadline || this.used >= 3000 || this.calls.length >= 4) throw Error("Trace budget reached");
      this.calls.push(now);
      this.used++;
      const response = await fetch(url, { method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({ jsonrpc:"2.0", id:1, method, params }), signal:AbortSignal.timeout(2500) });
      if (!response.ok) throw Error("RPC unavailable");
      const body = await response.json();
      if (body.error) throw Error("History unavailable");
      await new Promise(resolve => setTimeout(resolve, 260));
      return body.result;
    });
    if (result.reviewed) await db.query(`INSERT INTO market_traces(mint,developer,evidence) VALUES ($1,$2,$3)
      ON CONFLICT(mint) DO UPDATE SET developer=$2,evidence=$3,checked_at=now()`, [mint,developer,JSON.stringify(result)]);
    return result;
  }
}
