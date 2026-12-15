import { expect,it,vi } from "vitest";
import { combine,ringFor,split } from "./rings.js";
const calls=[{symbol:"SOL",pct:20},{symbol:"JUP",pct:-10}];
const portfolio={pct:-25,parts:[{symbol:"BONK",pct:-25}],trend:[0,-25]};
it("prefers shared portfolio in Smart and keeps sources independent",()=>{
  expect(combine("smart",calls,portfolio)).toMatchObject({pct:-25,source:"portfolio",calls:5,portfolio:-25});
  expect(combine("portfolio",calls,portfolio)).toMatchObject({pct:-25,source:"portfolio"});
  expect(combine("calls",calls,portfolio)).toMatchObject({pct:5,source:"calls"});
  expect(combine("portfolio",calls,null)).toBeNull();
  expect(combine("smart",calls,null)?.pct).toBe(5);
  expect(combine("smart",[],null)).toBeNull();
  for(let n=1;n<=8;n++)expect(split(Array(n).fill(calls[0]))).toHaveLength(n);
  expect(split(Array(10).fill(calls[1]))[7]).toMatchObject({symbol:"Others",pct:-10,count:3});
});
it("rechecks the viewer and never includes private holdings after sharing stops",async()=>{
  const exclude=new Set(["hidden"]);
  const sharing={portfolioFor:vi.fn().mockResolvedValueOnce({vis:{visible:true},wallets:[{id:9}],portfolio:{holdings:[]},exclude})
    .mockResolvedValue({vis:{visible:false},portfolio:null})};
  const history={widgetDay:vi.fn().mockResolvedValue({changePct:"-25",trend:[0,-25]})};
  const read=()=>ringFor(11,7,42,"portfolio",[],null,sharing as never,history as never);
  expect((await read())?.pct).toBe(-25);
  expect(sharing.portfolioFor).toHaveBeenCalledWith(11,42,7);
  expect(history.widgetDay).toHaveBeenCalledWith([9],{holdings:[]},exclude);
  expect(await read()).toBeNull();
  expect(history.widgetDay).toHaveBeenCalledTimes(1);
});
