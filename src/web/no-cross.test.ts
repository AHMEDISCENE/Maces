import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The owner never wants a cross in the interface. Closing is tuck(); see DESIGN.md.
it("draws no cross anywhere in the app", () => {
  for (const f of ["app.js", "app.html", "app.css"]) {
    const s = readFileSync(new URL(f, import.meta.url), "utf8");
    expect(s, f).not.toMatch(/icon\("x"|[Mm]18 6 ?L?6 18|m6 6 12 12|\u2715|\u2716|\u2573|&times;/);
  }
});
