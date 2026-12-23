import { describe, expect, it } from "vitest";
import { AnimarkClient } from "../src/api/client";
import snapshotJson from "../src/capabilities.snapshot.json";

// Opt-in (it needs the network and follows the live service, so it must not gate ordinary CI runs):
//   npm run check-capabilities:live
describe.skipIf(!process.env.ANIMARK_LIVE_CHECK)("capabilities snapshot vs the live service", () => {
  it("has the same diagram types and capabilities as list_diagram_types", async () => {
    const live = await new AnimarkClient(() => ({})).listCapabilities();
    expect(live.types).toEqual(snapshotJson.types);
    expect(live.capabilities).toEqual(snapshotJson.capabilities);
  }, 30_000);
});
