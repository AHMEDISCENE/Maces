import { expect,it,vi } from "vitest";
import { combine,ringFor,split } from "./rings.js";
const calls=[{symbol:"SOL",pct:20},{symbol:"JUP",pct:-10}];
const portfolio={pct:-25,parts:[{symbol:"BONK",pct:-25}],trend:[0,-25]};
it("uses one equal-weight overall and splits only visible sources",()=>{
  expect(combine("both",calls,portfolio)).toMatchObject({pct:-10,calls:5,portfolio:-25});
  expect(combine("portfolio",calls,portfolio)).toMatchObject({pct:-25,calls:null,callParts:[]});
  expect(combine("calls",calls,portfolio)).toMatchObject({pct:5,portfolio:null,holdings:[]});
  expect(combine("portfolio",calls,null)).toBeNull();
  expect(combine("both",calls,null)?.pct).toBe(5);
  expect(combine("both",[],null)).toBeNull();
  expect(split(Array(10).fill(calls[1]))[3]).toMatchObject({symbol:"Others",pct:-10,count:7});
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
