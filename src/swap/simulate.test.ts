import { it, expect } from "vitest";
import { Keypair, PublicKey, TransactionMessage, SystemProgram, VersionedTransaction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { simulateSale } from "./simulate.js";
import { KNOWN_TOKENS } from "../risk/rules.js";

const owner = Keypair.generate().publicKey;
const mint = new PublicKey(KNOWN_TOKENS.USDC!);
const tx = new VersionedTransaction(new TransactionMessage({ payerKey: owner,
  recentBlockhash: SystemProgram.programId.toBase58(),
  instructions: [SystemProgram.transfer({fromPubkey:owner,toPubkey:mint,lamports:1})]
}).compileToV0Message());
tx.signatures[0]!.fill(1);
async function check(state: string, sim: unknown, cap = "20") {
  const methods: string[] = [];
  let requested = "", unsigned = false;
  const account = { pubkey:getAssociatedTokenAddressSync(mint,owner).toBase58(),
    account:{owner:TOKEN_PROGRAM_ID.toBase58(),data:{parsed:{info:{state,owner:owner.toBase58(),mint:mint.toBase58(),tokenAmount:{amount:"10"}}}}}};
  const result = await simulateSale("sample", { order: async p => {
    requested = p.amount;
    return { ...p,inAmount:p.amount,outAmount:"1",transaction:Buffer.from(tx.serialize()).toString("base64") } as any;
  } }, owner.toBase58(),mint.toBase58(),cap,async (_,opts) => {
    const { method, params } = JSON.parse(String(opts?.body));
    methods.push(method);
    if (method === "simulateTransaction") {
      unsigned = params[1].sigVerify === false && VersionedTransaction.deserialize(Buffer.from(params[0],"base64")).signatures.every(s=>s.every(v=>v===0));
    }
    return Response.json({ result:{ value:method==="getTokenAccountsByOwner" ? (state==="missing"?[]:[account]) : sim } });
  });
  return {result,methods,requested,unsigned};
}
it("caps at available balance and only submits an unsigned simulation",async()=>{
  expect(await check("initialized",{err:null})).toEqual({result:{status:"passed",amount:"10"},
    requested:"10",unsigned:true,methods:["getTokenAccountsByOwner","simulateTransaction"]});
  expect((await check("initialized",{err:null},"5")).requested).toBe("5");
});
it.each([["missing","no_balance"],["frozen","frozen"]])("does not request a sale for %s accounts",async(state,status)=>{
  expect(await check(state,{})).toMatchObject({result:{status},requested:"",methods:["getTokenAccountsByOwner"]});
});
it("distinguishes unknown, fees and failed execution",async()=>{
  expect((await check("initialized",{})).result.status).toBe("unavailable");
  expect((await check("initialized",{err:"InsufficientFundsForFee"})).result.status).toBe("fees");
  expect((await check("initialized",{err:{InstructionError:[0,1]}})).result.status).toBe("failed");
});
