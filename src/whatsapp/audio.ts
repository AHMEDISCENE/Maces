import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpegPath from "ffmpeg-static";

/** Longest voice note Maces sends or keeps, in seconds. */
export const VOICE_MAX_SECONDS = 60;

/** Run ffmpeg on a file (a file, not a pipe: recordings from iPhones keep their index at the end). */
async function ffmpeg(input: Buffer, args: string[], ext: string): Promise<{ out: Buffer; log: string }> {
  if (!ffmpegPath) throw new Error("Voice notes are not available on this server");
  const base = join(tmpdir(), "maces-" + randomUUID());
  const inFile = base + ".in", outFile = base + "." + ext;
  await writeFile(inFile, input);
  try {
    const log = await new Promise<string>((resolve, reject) => {
      const p = spawn(ffmpegPath as unknown as string, ["-hide_banner", "-nostdin", "-y", "-i", inFile, ...args, outFile], { stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      p.stderr.on("data", (d) => { if (err.length < 20_000) err += String(d); });
      const timer = setTimeout(() => p.kill("SIGKILL"), 20_000);
      p.on("error", (e) => { clearTimeout(timer); reject(e); });
      p.on("close", (code) => { clearTimeout(timer); if (code === 0) resolve(err); else reject(new Error("Could not read that recording")); });
    });
    return { out: await readFile(outFile), log };
  } finally {
    await rm(inFile, { force: true }); await rm(outFile, { force: true });
  }
}

/** Seconds from ffmpeg's "Duration: 00:00:12.34" line, or its last "time=" progress mark. */
export function secondsFromLog(log: string): number | null {
  const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(log);
  const t = [...log.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)].pop();
  const m = d ?? t;
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/**
 * A recording from the browser (WebM, MP4 or OGG) made ready for WhatsApp: an OGG Opus voice note
 * (what WhatsApp plays with its own play bar), cut at 60 seconds, plus an MP3 copy that plays in every browser.
 */
export async function toVoiceNote(input: Buffer): Promise<{ ogg: Buffer; mp3: Buffer; seconds: number }> {
  const { out: ogg, log } = await ffmpeg(input, [
    "-t", String(VOICE_MAX_SECONDS), "-vn", "-map_metadata", "-1", "-avoid_negative_ts", "make_zero",
    // Shaped like a voice note recorded in WhatsApp itself (mono Opus, 16 kHz, 20 ms frames), which its Android app insists on.
    "-ac", "1", "-ar", "16000", "-c:a", "libopus", "-b:a", "24k", "-vbr", "on", "-frame_duration", "20", "-application", "voip", "-f", "ogg"], "ogg");
  const mp3 = await toPlayable(ogg);
  const raw = [...log.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)].pop();
  const seconds = raw ? Number(raw[1]) * 3600 + Number(raw[2]) * 60 + Number(raw[3]) : secondsFromLog(log) ?? 1;
  return { ogg, mp3, seconds: Math.max(1, Math.min(VOICE_MAX_SECONDS, Math.round(seconds))) };
}

/** Any voice note as a small MP3, so it plays in Safari, Chrome and Firefox alike. */
export async function toPlayable(input: Buffer): Promise<Buffer> {
  return (await ffmpeg(input, ["-vn", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "48k", "-f", "mp3"], "mp3")).out;
}
