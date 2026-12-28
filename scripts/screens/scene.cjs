// What to open and picture. `ev` runs a function inside the page, with the app's own functions in reach.
const path = require("path"), os = require("os"), OUT = process.env.OUT || path.join(os.tmpdir(), "maces-screens");
module.exports = async ({ p, ev, phone, tag, out }) => {
  const wait = (t) => p.waitForTimeout(t), errors = []; p.on("pageerror", (e) => errors.push(String(e).slice(0, 140)));
  const close = async () => { await ev(() => { closeBig(); closeDrawer(); closeModal(); }); await wait(350); };
  await close(); await ev(() => pickChat(1)); await wait(1200);
  if (phone) { await ev(() => setMView("overview")); await wait(700); }
  const go = async (name, open) => {
    try {
      await p.evaluate(open); await wait(1200); await p.screenshot({ path: path.join(OUT, `${tag}_${name}.png`) });
      out.push(`${tag} ${name}: sideways overflow ${await ev(() => document.documentElement.scrollWidth - innerWidth)}`);
    } catch (e) { out.push(`${tag} ${name}: FAILED ${String(e).slice(0, 150)}`); }
    await close();
  };
  await go("overview", () => {});
  await go("market", () => openMarketView());
  await go("pin", () => openMarket(null, S.calls[0].token.address, "pin"));
  await go("swap", () => openMarket(null, S.calls[0].token.address, "swap"));
  await go("settings", () => openSettings());
  await go("wallet", () => openAddWallet());
  out.push(`${tag} errors ${JSON.stringify([...new Set(errors)])}`);
};
