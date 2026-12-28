import { expect, it } from "vitest";
import { bookTop } from "./perps/synthetix.js";
it("shows only recent two-sided Synthetix books", () => {
  const response = { bids: [["10","2"]], asks: [["11","1"]] };
  const data = { status: "ok", timestamp: 50000, response };
  expect(bookTop(data, 51000)).toEqual({bid:10,ask:11,at:50000});
  expect(bookTop(data, 66000)).toBeNull();
  for (const bids of [[], [["0","1"]], [["12","1"]], [["10","0"]]]) {
    expect(bookTop({...data,response:{...response,bids}},51000)).toBeNull();
  }
});
