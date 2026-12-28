import { it, expect } from "vitest";
import { AccountType, ExtensionType, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { transferCheck } from "./transfer-check.js";

it("detects non-transferable mints without treating ordinary mints or unavailable RPC as safe", async () => {
  const mint = "A".repeat(44);
  const data = Buffer.alloc(170);
  data[45] = 1;
  data[165] = AccountType.Mint;
  data.writeUInt16LE(ExtensionType.NonTransferable, 166);
  const sample = (owner: string, bytes: Buffer) => async () => Response.json({
    result: { value: { owner, data: [bytes.toString("base64"), "base64"] } },
  });
  expect((await transferCheck("sample", mint, sample(TOKEN_2022_PROGRAM_ID.toBase58(), data)))?.level).toBe("danger");
  expect((await transferCheck("sample", mint, sample(TOKEN_PROGRAM_ID.toBase58(), data.subarray(0,82))))?.level).toBe("not_checked");
  const frozen = Buffer.concat([data, Buffer.from([2])]);
  frozen.writeUInt16LE(ExtensionType.DefaultAccountState,166);
  frozen.writeUInt16LE(1,168);
  expect((await transferCheck("sample", mint, sample(TOKEN_2022_PROGRAM_ID.toBase58(), frozen)))?.reason).toContain("frozen");
  expect(await transferCheck("sample", mint, async () => new Response("", {status:503}))).toBeNull();
});

it("keeps on-chain controls visible through a market outage", async () => {
  const { MarketService } = await import("./service.js");
  const data = Buffer.alloc(82);
  data[45] = 1;
  data[44] = 6;
  const oldFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => Response.json({result:{value:{owner:TOKEN_PROGRAM_ID.toBase58(),data:[data.toString("base64"),"base64"]}}});
    const service = new MarketService({query:async()=>({rows:[]})} as any,
      {token:async()=>{throw Error("offline")}} as any,{ensureRisk:async()=>{}} as any);
    service.mintRpc = "sample";
    const result = await service.token("A".repeat(44));
    expect(result.priceUsd).toBeNull();
    expect(result.risk.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({id:"honeypot",level:"not_checked"}),
      expect.objectContaining({id:"freeze_authority",level:"ok"}),
      expect.objectContaining({id:"mint_authority",level:"ok"}),
    ]));
  } finally { globalThis.fetch = oldFetch; }
});
