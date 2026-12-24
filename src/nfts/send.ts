import { randomUUID } from "node:crypto";
import { ASSOCIATED_TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { ComputeBudgetProgram, PublicKey, SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY, Transaction, TransactionInstruction, VersionedTransaction } from "@solana/web3.js";
import type { Db } from "../db/pool.js";
import { ChainError, CHAINS, checksum, word, type Chains } from "../evm/chain.js";
import { TransferError, type Transfers } from "../pay/transfer.js";
import { SUI_ADDRESS } from "./links.js";
import { NftError, type NftNet, type NftSources, type Piece } from "./sources.js";

/**
 * Sending one NFT from the person's own wallet. Maces checks the address and who owns it, and prepares the
 * step; the wallet shows it and signs. Maces never holds a key or an NFT, and can't send without that signature.
 */
const CORE = new PublicKey("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d"), META = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s"), RULES = new PublicKey("auth9SigNpDKz4sJJ1DfCTuZrZNSAgh9sFD3rboVmgg");
const KEEP = 15 * 60_000;
const bad = (m: string) => new NftError(m, 400);

/** A tidy address, or an error that says what's wrong with it. */
export function checkAddress(network: NftNet, raw: string): string {
  const a = raw.trim();
  if (network === "solana") {
    let k: PublicKey; try { k = new PublicKey(a); } catch { throw bad(/^0x/i.test(a) ? "That's not a Solana address. Solana addresses don't start with 0x." : "That isn't a Solana address"); }
    if (k.toBase58() !== a) throw bad("That isn't a Solana address");
    if (!PublicKey.isOnCurve(k.toBytes())) throw bad("That address isn't a wallet, so an NFT sent there could be lost. Ask for the wallet address itself.");
    return a;
  }
  if (network === "sui") {
    const v = a.toLowerCase();
    if (/^0x[0-9a-f]{40}$/.test(v)) throw bad("That's an Ethereum address. Sui addresses are longer: 0x and 64 characters.");
    if (!SUI_ADDRESS.test(v) || /^0x0{50}/.test(v)) throw bad("That isn't a Sui address");
    return v;
  }
  const v = a.toLowerCase();
  if (SUI_ADDRESS.test(v)) throw bad("That's a Sui address. This NFT is on " + CHAINS[network].name + ".");
  if (!/^0x[0-9a-f]{40}$/.test(v)) throw bad(`That isn't an address on ${CHAINS[network].name}`);
  // Mixed case is a built-in typing check: if it's there, it has to add up.
  if (a.slice(2) !== a.slice(2).toLowerCase() && a.slice(2) !== a.slice(2).toUpperCase() && checksum(v) !== a) throw bad("That address has a typing mistake in it. Copy it again.");
  if (/^0x0{30}/.test(v) || /dead$/.test(v) && /^0x0{20}/.test(v)) throw bad("Nobody owns that address. Anything sent there is gone.");
  return v;
}

/** The parts of a Solana NFT's metadata that decide how it moves. */
export function readMetadata(b: Buffer): { standard: number | null; rules: PublicKey | null } {
  let i = 65; const str = () => { i += 4 + b.readUInt32LE(i); }, opt = (size: number) => { const on = b[i++] === 1; if (on) i += size; return on; };
  str(); str(); str(); i += 2;
  if (b[i++] === 1) i += 4 + b.readUInt32LE(i) * 34;
  i += 2; opt(1);
  const standard = b[i++] === 1 ? b[i++]! : null;
  opt(33); opt(17); opt(9);
  const rules = b[i++] === 1 && b[i++] === 0 && b[i++] === 1 ? new PublicKey(b.subarray(i, i + 32)) : null;
  return { standard, rules };
}
const pda = (...seeds: (Buffer | PublicKey)[]) => PublicKey.findProgramAddressSync([Buffer.from("metadata"), META.toBuffer(), ...seeds.map((s) => (s instanceof PublicKey ? s.toBuffer() : s))], META)[0];
const key = (pubkey: PublicKey, w = false, s = false) => ({ pubkey, isWritable: w, isSigner: s });

interface Held { uid: number; network: NftNet; wallet: string; to: string; piece: Piece; at: number; sol?: { moves: string[]; lastValid: number; slot: number } }
export class NftSends {
  private readonly held = new Map<string, Held>();
  constructor(private readonly db: Db, private readonly src: NftSources, private readonly sol: Transfers | null, private readonly evm: Chains | null, private readonly now: () => number = Date.now) {}

  async prepare(uid: number, piece: Piece, rawTo: string) {
    if (piece.stuck) throw new NftError(piece.stuck, 409);
    const to = checkAddress(piece.network, rawTo), from = piece.wallet;
    if (to === from) throw bad("That's the wallet it's already in");
    if (piece.network !== "solana" && piece.network !== "sui" && piece.id.startsWith(to + ":")) throw bad("That's the NFT's own contract, not a wallet. Anything sent there is lost.");
    for (const [k, h] of this.held) if (this.now() - h.at > KEEP) this.held.delete(k);
    const id = randomUUID(), h: Held = { uid, network: piece.network, wallet: from, to, piece, at: this.now() };
    let step: object, warn: string | null = null, fee: string;
    if (piece.network === "solana") {
      const built = await this.solana(from, to, piece.id); h.sol = { moves: built.moves, lastValid: built.lastValidBlockHeight, slot: built.minContextSlot };
      step = { tx: built.tx }; fee = "A small network fee in SOL. If they never held this one, about 0.002 SOL more to open a place for it.";
    } else if (piece.network === "sui") {
      await this.suiOwned(piece.id, from); step = { object: piece.id }; fee = "A small network fee in SUI.";
    } else { const e = await this.evmStep(piece.network, from, to, piece.id, piece.kind); step = e.step; warn = e.contract ? "This address is an app or a smart wallet, not an ordinary wallet. Only go on if you're sure they can get NFTs out of it." : null; fee = `A network fee in ${CHAINS[piece.network].coin}. Your wallet shows how much.`; }
    this.held.set(id, h);
    const known = await this.db.query("SELECT 1 FROM nft_sends WHERE user_id = $1 AND recipient = $2 AND status = 'success' LIMIT 1", [uid, to]), own = await this.db.query("SELECT 1 FROM wallets WHERE user_id = $1 AND address = $2 UNION ALL SELECT 1 FROM nft_addresses WHERE user_id = $1 AND address = $2 LIMIT 1", [uid, to]);
    return { id, network: piece.network, from, to, step, fee, warn, before: own.rowCount ? "own" : known.rowCount ? "sent" : "new" };
  }

  // ---- Solana ----
  private async solana(from: string, to: string, asset: string) {
    if (!this.sol) throw new NftError("Sending on Solana is off on this server", 503);
    const c = this.sol.conn, me = new PublicKey(from), them = new PublicKey(to), id = new PublicKey(asset), [acc, dest] = await c.getMultipleAccountsInfo([id, them]);
    if (!acc) throw new NftError("Solana doesn't have that NFT any more", 404);
    if (dest && !dest.owner.equals(SystemProgram.programId)) throw bad("That address belongs to an app, not a person's wallet. Ask for the wallet address itself.");
    const t = new Transaction().add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }));
    if (acc.owner.equals(CORE)) {
      if (acc.data[0] !== 1 || !new PublicKey(acc.data.subarray(1, 33)).equals(me)) throw gone();
      const group = acc.data[33] === 2 ? new PublicKey(acc.data.subarray(34, 66)) : CORE;
      t.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 120_000 }), new TransactionInstruction({ programId: CORE, data: Buffer.from([14, 0]), keys: [key(id, true), key(group), key(me, true, true), key(CORE), key(them), key(SystemProgram.programId), key(CORE)] }));
    } else if (acc.owner.equals(TOKEN_PROGRAM_ID) || acc.owner.equals(TOKEN_2022_PROGRAM_ID)) {
      const program = acc.owner, held = (await c.getParsedTokenAccountsByOwner(me, { mint: id })).value.find((x) => x.account.data.parsed?.info?.tokenAmount?.amount === "1");
      if (!held) throw gone();
      const meta = pda(id), info = await c.getAccountInfo(meta), dst = getAssociatedTokenAddressSync(id, them, false, program), kind = info?.owner.equals(META) ? readMetadata(info.data) : { standard: null, rules: null };
      if (kind.standard === 4 || kind.standard === 5) {
        const record = (token: PublicKey) => pda(id, Buffer.from("token_record"), token);
        t.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 350_000 }), new TransactionInstruction({ programId: META, data: Buffer.from([49, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]), keys: [
          key(held.pubkey, true), key(me), key(dst, true), key(them), key(id), key(meta, true), key(pda(id, Buffer.from("edition"))), key(record(held.pubkey), true), key(record(dst), true), key(me, false, true), key(me, true, true),
          key(SystemProgram.programId), key(SYSVAR_INSTRUCTIONS_PUBKEY), key(program), key(ASSOCIATED_TOKEN_PROGRAM_ID), key(kind.rules ? RULES : META), key(kind.rules ?? META)] }));
      } else {
        if (held.account.data.parsed.info.state === "frozen") throw new NftError(LOCKED, 409);
        t.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 90_000 }), createAssociatedTokenAccountIdempotentInstruction(me, dst, them, id, program), createTransferCheckedInstruction(held.pubkey, id, dst, me, 1n, 0, [], program));
      }
    } else throw new NftError("Maces can't send this kind yet. Use your wallet app.", 409);
    const built = await this.sol.finish(t, from), v = new VersionedTransaction(t.compileMessage()), sim = await c.simulateTransaction(v, { sigVerify: false }).catch(() => null);
    if (sim?.value.err) {
      const logs = (sim.value.logs ?? []).join("\n");
      if (/insufficient lamports|insufficient funds/i.test(logs) || /InsufficientFundsForRent|AccountNotFound/.test(JSON.stringify(sim.value.err))) throw new NftError("Not enough SOL in that wallet for the network fee", 409);
      throw new NftError(/Token is locked|frozen|sale delegate/i.test(logs) ? LOCKED : "A test run of this send failed, so nothing was sent. It may be locked, staked or listed for sale.", 409);
    }
    return built;
  }

  // ---- Ethereum and Base ----
  private async evmStep(n: "ethereum" | "base", from: string, to: string, item: string, kind: string) {
    if (!this.evm) throw new NftError("Sending on this chain is off on this server", 503);
    const [contract, token] = item.split(":") as [string, string], id = BigInt(token), many = kind === "erc1155";
    const has = await this.evm.rpc(n, "eth_call", [{ to: contract, data: many ? "0x00fdd58e" + word(from) + word(id) : "0x6352211e" + word(id) }, "latest"]).catch((e) => { if (e instanceof ChainError && e.reverted) return "0x"; throw e; }) as string;
    if (many ? !(BigInt(has === "0x" ? 0 : has.slice(0, 66)) > 0n) : "0x" + has.slice(26, 66).toLowerCase() !== from) throw gone();
    const data = many ? "0xf242432a" + word(from) + word(to) + word(id) + word(1) + word(160) + word(0) : "0x42842e0e" + word(from) + word(to) + word(id);
    const [gas, code] = await Promise.all([this.evm.rpc(n, "eth_estimateGas", [{ from, to: contract, data, value: "0x0" }]).catch((e) => {
      if (!(e instanceof ChainError && e.reverted)) throw e;
      throw new NftError(/insufficient funds/i.test(e.message) ? `Not enough ${CHAINS[n].coin} for the network fee on ${CHAINS[n].name}` : "A test run of this send failed, so nothing was sent. It may be locked or staked, or that address can't hold NFTs.", 409);
    }), this.evm.rpc(n, "eth_getCode", [to, "latest"])]);
    // 0xef0100: an ordinary wallet that switched on smart features. Still a person's own address.
    return { contract: typeof code === "string" && code !== "0x" && !code.startsWith("0xef0100"), step: { chainId: CHAINS[n].id, from, tx: { to: contract, data, value: "0x0", gas: "0x" + ((BigInt(gas) * 125n) / 100n).toString(16) } } };
  }

  // ---- Sui ----
  private async suiOwned(id: string, from: string) {
    const o = (await this.src.suiAsk("query($i:SuiAddress!){object(address:$i){owner{__typename ... on AddressOwner{address{address}}}}}", { i: id }))?.object;
    if (o?.owner?.address?.address !== from) throw gone();
  }

  // ---- After signing ----
  /** Solana: Maces sends what was signed, if it is still what it prepared. Elsewhere the wallet already sent it, and this is its receipt. */
  async sent(uid: number, id: string, o: { signed?: string; hash?: string }): Promise<{ hash: string }> {
    const h = this.held.get(id);
    if (!h || h.uid !== uid || this.now() - h.at > KEEP) throw new NftError("This took too long. Go back and try again.", 409);
    let hash = o.hash ?? "";
    if (h.sol) {
      if (!o.signed || !this.sol) throw bad("Nothing was signed");
      const ok = await this.sol.checkSigned(o.signed, h.wallet, h.sol.moves);
      if (!ok.ok) throw new NftError("Your wallet signed something different from what you reviewed, so Maces didn't send it.", 409);
      try { hash = await this.sol.send(o.signed, h.sol.slot); } catch (e) { throw e instanceof TransferError ? new NftError(e.message.replace(/payment|transfer/gi, "send"), e.status) : e; }
    } else if (!(h.network === "sui" ? /^[1-9A-HJ-NP-Za-km-z]{40,50}$/ : /^0x[0-9a-f]{64}$/).test(hash)) throw bad("That isn't a receipt");
    this.held.delete(id);
    const r = await this.db.query("INSERT INTO nft_sends (id, user_id, network, wallet, recipient, item, name, status, tx_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,'sent',$8) ON CONFLICT DO NOTHING", [id, uid, h.network, h.wallet, h.to, h.piece.id, h.piece.name, hash]);
    if (!r.rowCount) throw new NftError("That one is already recorded", 409);
    this.src.forget(h.wallet);
    return { hash };
  }
  /** Read from the chain each time someone looks, until it's settled. */
  async status(uid: number, id: string): Promise<{ status: string; hash: string; network: NftNet } | null> {
    const s = (await this.db.query("SELECT status, tx_hash AS hash, network, wallet, recipient, item, created_at AS at FROM nft_sends WHERE id = $1 AND user_id = $2", [id, uid])).rows[0];
    if (!s) return null;
    let now: string | null = null;
    if (s.status === "sent") {
      if (s.network === "solana") { const v = (await this.sol?.conn.getSignatureStatuses([s.hash], { searchTransactionHistory: true }).catch(() => null))?.value[0]; now = v?.err ? "failed" : v && v.confirmationStatus !== "processed" ? "success" : null; }
      else if (s.network === "sui") { const e = (await this.src.suiAsk("query($d:String!){transactionEffects(digest:$d){status transaction{sender{address}}}}", { d: s.hash }).catch(() => null))?.transactionEffects; now = !e ? null : e.status !== "SUCCESS" ? "failed" : e.transaction?.sender?.address === s.wallet ? "success" : "unread"; }
      else { const r = await this.evm?.receipt(s.network, s.hash).catch(() => null); now = !r ? null : !r.ok ? "failed" : r.from === s.wallet && r.to === s.item.split(":")[0] ? "success" : "unread"; }
      // Solana drops what it never took within minutes; after an hour without an answer, it isn't coming.
      if (!now && this.now() - new Date(s.at).getTime() > 3600_000) now = s.network === "solana" ? "failed" : "unread";
      if (now) { await this.db.query("UPDATE nft_sends SET status = $2 WHERE id = $1 AND status = 'sent'", [id, now]); this.src.forget(s.wallet); }
    }
    return { status: now ?? s.status, hash: s.hash, network: s.network };
  }
}
const gone = () => new NftError("That NFT isn't in this wallet any more", 409);
const LOCKED = "It's locked, for example staked or listed for sale. Take it off sale or unstake it first.";
