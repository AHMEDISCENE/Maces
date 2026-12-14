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
  expect(await transferCheck("sample", mint, async () => new Response("", {status:503}))).toBeNull();
});
