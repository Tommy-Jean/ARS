import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {Speaker} from "../src/speaker";

beforeEach(()=>{vi.useFakeTimers();vi.stubGlobal("window",globalThis);});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
it("continues captions and never calls the Windows voice when local voice is unavailable",async()=>{
  const speak=vi.fn();
  vi.stubGlobal("speechSynthesis",{speak});
  const speaker=new Speaker(); speaker.state="fallback";
  const started=vi.fn(), ended=vi.fn();
  speaker.say("One sentence",started,ended);
  speaker.say("Another sentence",started,ended);
  expect(started).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5000);
  expect(started).toHaveBeenCalledTimes(2);
  expect(ended).toHaveBeenCalledTimes(2);
  expect(speak).not.toHaveBeenCalled();
  expect(speaker.speaking).toBe(false);
});
it("a stalled native synthesis cannot pile up native calls or lock the speech queue",async()=>{
  const speaker=new Speaker();speaker.state="ready";
  const generate=vi.fn(()=>new Promise(()=>{}));
  Object.assign(speaker,{tts:{generate}});
  const end=vi.fn(),start=vi.fn();
  for(let i=0;i<4;i++) speaker.say("Test sentence",start,end);
  expect(generate).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(18000+5000);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(end).toHaveBeenCalledTimes(4);
  expect(speaker.speaking).toBe(false);
  speaker.say("Further question",start,end);
  await vi.advanceTimersByTimeAsync(5000);
  expect(end).toHaveBeenCalledTimes(5);
  expect(generate).toHaveBeenCalledTimes(1);
});
it("stop clears caption playback and queued callbacks immediately",async()=>{
  const speaker=new Speaker();const start=vi.fn(),end=vi.fn();
  speaker.say("First",start,end);speaker.say("Second",start,end);
  speaker.stop();
  await vi.advanceTimersByTimeAsync(40000);
  expect(start).toHaveBeenCalledTimes(1);
  expect(end).not.toHaveBeenCalled();
  expect(speaker.speaking).toBe(false);
});
