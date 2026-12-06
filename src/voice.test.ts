import { spawnSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import { describe, expect, it } from "vitest";
import { toVoiceNote } from "./whatsapp/audio.js";
import { mediaOf } from "./whatsapp/text.js";

// A 3-second tone recorded the way Chrome does it (WebM Opus), made with the bundled ffmpeg.
function webmTone(seconds: number): Buffer {
  const r = spawnSync(ffmpegPath as unknown as string, ["-hide_banner", "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`, "-c:a", "libopus", "-f", "webm", "pipe:1"], { maxBuffer: 10_000_000 });
  return r.stdout;
}

describe("voice notes", () => {
  it("turns a browser recording into a WhatsApp voice note and a playable copy", async () => {
    const v = await toVoiceNote(webmTone(3));
    expect(v.ogg.subarray(0, 4).toString()).toBe("OggS");
    expect(v.mp3.length).toBeGreaterThan(1000);
    expect(v.seconds).toBe(3);
  });

  it("cuts anything longer at one minute", async () => {
    expect((await toVoiceNote(webmTone(65))).seconds).toBe(60);
  });

  it("keeps received voice notes up to a minute, not longer audio", () => {
    expect(mediaOf({ audioMessage: { seconds: 12, mimetype: "audio/ogg; codecs=opus", fileLength: 20000, ptt: true } } as any)).toMatchObject({ kind: "voice" });
    expect(mediaOf({ audioMessage: { seconds: 300, mimetype: "audio/mpeg", fileLength: 2_000_000 } } as any)).toBeNull();
  });
});

describe("photos and videos", () => {
  it("keeps photos and short videos, never view-once ones", async () => {
    const { mediaOf } = await import("./whatsapp/text.js");
    expect(mediaOf({ imageMessage: { mimetype: "image/jpeg", fileLength: 1000 } } as any)?.kind).toBe("image");
    expect(mediaOf({ videoMessage: { mimetype: "video/mp4", seconds: 20 } } as any)?.kind).toBe("video");
    expect(mediaOf({ videoMessage: { mimetype: "video/mp4", seconds: 200 } } as any)).toBeNull();
    expect(mediaOf({ viewOnceMessageV2: { message: { imageMessage: { mimetype: "image/jpeg" } } } } as any)).toBeNull();
  });
});
