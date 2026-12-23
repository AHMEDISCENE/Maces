import { it, expect, vi, afterEach } from "vitest";
import { PublicKey } from "@solana/web3.js";
import { projectLinks, publicLink, sharedLinks, walletProfile, socials } from "./socials.js";
import * as sns from "@bonfida/spl-name-service";
vi.mock("@bonfida/spl-name-service", async (original) => ({
  ...await original<typeof sns>(), getHandleAndRegistryKey:vi.fn(), getTwitterRegistry:vi.fn(),
  getTwitterRegistryKey:vi.fn(), getPrimaryDomain:vi.fn()
}));
afterEach(()=>{vi.unstubAllGlobals();vi.clearAllMocks()});
const a="A".repeat(44), b="B".repeat(44), c="C".repeat(44);
it("normalizes public handles and removes tracking",()=>{
  expect(projectLinks({twitter_handle:"https://twitter.com/Sample_1?ref=app", telegram_handle:"@group1",
    websites:["https://example.org/?tracking=1","https://example.org"]}).map(x=>x.url))
    .toEqual(["https://x.com/sample_1","https://t.me/group1","https://example.org"]);
});
it.each(["javascript:alert(1)","https://127.0.0.1","https://example.org@fake.org","https://localhost",
  "https://t.me/+private","https://x.com/intent","https://t.me/joinchat/abc","https://x.com/a/status/123"])(" rejects %s",value=>{
  expect(projectLinks({twitter_handle:value,telegram_handle:value,websites:[value]})).toEqual([]);
});
it("matches exact links, excluding the current mint and duplicates",()=>{
  const links=[publicLink("X","sample")!];
  const payload={twitter_handle:"Sample",developer_address:c};
  expect(sharedLinks(links,[{mint:a,payload},{mint:b,payload},{mint:b,payload},{mint:c,payload:{twitter_handle:"samplex"}}],a,a))
    .toEqual([{mint:b,labels:["@Sample"],differentWallet:true}]);
});
it("requires both registry directions and ignores stale primary names",async()=>{
  const owner=new PublicKey(a), key=new PublicKey(b);
  vi.mocked(sns.getHandleAndRegistryKey).mockResolvedValue(["sample",key]);
  vi.mocked(sns.getTwitterRegistryKey).mockResolvedValue(key);
  vi.mocked(sns.getTwitterRegistry).mockResolvedValue({owner} as any);
  vi.mocked(sns.getPrimaryDomain).mockResolvedValue({reverse:"sample",stale:false} as any);
  expect(await walletProfile("https://example.org",a)).toMatchObject({domain:"sample.sol",x:{label:"@sample"}});
  vi.mocked(sns.getTwitterRegistry).mockResolvedValue({owner:key} as any);
  vi.mocked(sns.getPrimaryDomain).mockResolvedValue({reverse:"old",stale:true} as any);
  expect(await walletProfile("https://example.org",a)).toMatchObject({domain:null,x:null});
});
it("uses only the exact Solana base token from DEX Screener",async()=>{
  const pair=(address:string,label:string)=>({chainId:"solana",baseToken:{address},info:{socials:[{type:"twitter",url:"https://x.com/"+label}]}});
  vi.stubGlobal("fetch",async()=>Response.json([pair(b,"wrong"),pair(a,"correct")]));
  const result=await socials({query:async()=>({rows:[]})} as any,undefined,a,null,null);
  expect(result.project.map(p=>p.label)).toEqual(["@correct"]);
  expect(result.profile).toBeNull();
});
