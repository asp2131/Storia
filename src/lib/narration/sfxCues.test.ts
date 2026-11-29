import { describe, expect, it } from "vitest";
import { buildMixFilter, dryNarrationUrl, parseCues, resolveCueTimes, type SfxCue } from "./sfxCues";

// Hat Trickster p3 timings
const words = [
  { word: "It’s", start: 0, end: 0.32 },
  { word: "time", start: 0.48, end: 0.64 },
  { word: "to", start: 0.72, end: 0.8 },
  { word: "ROLL!", start: 0.88, end: 1.84 },
  { word: "Ollie!", start: 2.59, end: 3.23 },
];
const SUPA = "https://x.supabase.co";
const cue = (over: Partial<SfxCue>): SfxCue => ({
  wordIndex: 3, word: "ROLL!", url: `${SUPA}/storage/v1/object/public/b/sfx.mp3`, gain: 0.5, offsetMs: -100, ...over,
});

describe("resolveCueTimes", () => {
  it("anchors to the word start plus offset, clamped at 0; apostrophe style doesn't matter", () => {
    expect(resolveCueTimes([cue({}), cue({ wordIndex: 0, word: "it's", offsetMs: -500 })], words)).toEqual([780, 0]);
  });

  it("re-finds the word after re-narration shifts indexes, ignoring case/punctuation", () => {
    const shifted = [{ word: "Now", start: 0, end: 0.2 }, ...words.map((w) => ({ ...w, start: w.start + 0.3 }))];
    expect(resolveCueTimes([cue({ word: "roll" })], shifted)).toEqual([1080]);
  });

  it("drops cues whose word is gone", () => {
    expect(resolveCueTimes([cue({ word: "skate" })], words)).toEqual([null]);
  });
});

describe("buildMixFilter", () => {
  it("delays each leg and mixes without normalizing the voice", () => {
    expect(buildMixFilter([{ atMs: 780, gain: 0.45 }, { atMs: 2440, gain: 0.6 }])).toBe(
      "[1:a]adelay=780:all=1,volume=0.45[s1];[2:a]adelay=2440:all=1,volume=0.6[s2];" +
        "[0:a][s1][s2]amix=inputs=3:duration=longest:normalize=0,alimiter=limit=0.95[out]"
    );
  });
});

describe("parseCues", () => {
  it("rejects URLs outside our storage (server fetches them)", () => {
    expect(parseCues([cue({ url: "http://169.254.169.254/latest" })], SUPA)).toBeTypeOf("string");
    expect(parseCues([cue({ url: `${SUPA}.evil.com/storage/v1/object/public/x.mp3` })], SUPA)).toBeTypeOf("string");
  });

  it("clamps gain and offset", () => {
    expect(parseCues([cue({ gain: 9, offsetMs: -99999 })], SUPA)).toMatchObject([{ gain: 1.5, offsetMs: -2000 }]);
  });
});

describe("dryNarrationUrl", () => {
  const sfx = { dryUrl: "dry.mp3", wetUrl: "wet.mp3", cues: [] };
  it("uses the stored dry source while our mix is live", () => expect(dryNarrationUrl("wet.mp3", sfx)).toBe("dry.mp3"));
  it("treats a new narration_url as the new dry source", () => expect(dryNarrationUrl("new.mp3", sfx)).toBe("new.mp3"));
});
