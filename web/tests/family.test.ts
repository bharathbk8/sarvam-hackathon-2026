import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MESSAGE_SECONDS, Phone } from "../src/audio";
import { Coach, type Tools } from "../src/coach";
import { Family, type Shelf } from "../src/family";
import { hasVoice } from "../src/sound";
import { WhistleListener } from "../src/whistle";

function fakeShelf(overrides: Partial<Shelf> = {}) {
  const kept = new Map<string, unknown>();
  const shelf: Shelf = {
    get: async (key) => kept.get(key),
    put: async (key, clip) => void kept.set(key, clip),
    delete: async (key) => void kept.delete(key),
    ...overrides,
  };
  return { kept, shelf, family: new Family(shelf) };
}

const clip = (text: string) => new Blob([text], { type: "audio/wav" });
const blocked = async () => Promise.reject(new Error("blocked"));
const never = () => new Promise<never>(() => {});

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("keeping messages", () => {
  test("a message is stored, read back, replaced and deleted on its own", async () => {
    const { family } = fakeShelf();
    await family.save("family_hello", clip("first"));
    await family.save("family_well_done", clip("praise"));
    await family.save("family_hello", clip("second"));
    expect(await (await family.read("family_hello"))?.text()).toBe("second");

    await family.delete("family_hello");
    expect(await family.read("family_hello")).toBeNull();
    expect(await (await family.read("family_well_done"))?.text()).toBe("praise");
  });

  test.each([
    ["nothing", undefined],
    ["something that is not a recording", "text"],
    ["an empty recording", new Blob([])],
  ])("%s reads as no message", async (_, value) => {
    const { family } = fakeShelf({ get: async () => value });
    expect(await family.read("family_hello")).toBeNull();
  });

  test("blocked storage reads as no message, but saving and deleting say they failed", async () => {
    const { family } = fakeShelf({ get: blocked, put: blocked, delete: blocked });
    expect(await family.read("family_hello")).toBeNull();
    await expect(family.save("family_hello", clip("x"))).rejects.toThrow("blocked");
    await expect(family.delete("family_hello")).rejects.toThrow("blocked");
  });

  test("a browser without IndexedDB reads as no message", async () => {
    expect(await new Family().read("family_hello")).toBeNull();
  });

  test("storage that never answers is not waited for", async () => {
    vi.useFakeTimers();
    const { family } = fakeShelf({ get: never, put: never });
    const read = family.read("family_hello");
    const saved = expect(family.save("family_hello", clip("x"))).rejects.toThrow("did not answer");
    await vi.advanceTimersByTimeAsync(6000);
    expect(await read).toBeNull();
    await saved;
  });
});

test("silence and a single click are not a voice, speech is", () => {
  const rate = 16000;
  const chunk = (level: number, seconds: number) => new Float32Array(rate * seconds).fill(level);
  expect(hasVoice([], rate)).toBe(false);
  expect(hasVoice([chunk(0.001, 3)], rate)).toBe(false);
  expect(hasVoice([chunk(0.001, 1), chunk(0.5, 0.05)], rate)).toBe(false);
  expect(hasVoice([chunk(0.001, 1), chunk(0.1, 0.5)], rate)).toBe(true);
});

/** Stands in for the browser's microphone and speaker. */
function fakeBrowser(getUserMedia?: () => Promise<unknown>) {
  const track = { readyState: "live", stop: vi.fn(() => void (track.readyState = "ended")) };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
  const nodes: { port: { onmessage: ((event: { data: Float32Array }) => void) | null } }[] = [];
  const sources: { start: () => void; stop: ReturnType<typeof vi.fn> }[] = [];
  const node = () => ({ connect: (to: unknown) => to, start: () => {}, stop: vi.fn() });
  vi.stubGlobal(
    "AudioContext",
    class {
      state = "running";
      sampleRate = 48000;
      currentTime = 0;
      destination = {};
      audioWorklet = { addModule: async () => {} };
      resume = async () => {};
      close = async () => {};
      createOscillator = () => ({ ...node(), frequency: { value: 0 } });
      createGain = () => ({ ...node(), gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } });
      createMediaStreamSource = node;
      createBufferSource = () => {
        const source = node();
        sources.push(source);
        return source;
      };
      decodeAudioData = async (data: ArrayBuffer) => {
        if (new TextDecoder().decode(data) === "broken") throw new Error("cannot decode");
        return { duration: 2 };
      };
    },
  );
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port = { onmessage: null };
      constructor() {
        nodes.push(this);
      }
    },
  );
  const asked = vi.fn(getUserMedia ?? (async () => stream));
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: asked } });
  /** Sends one second of sound from the microphone. */
  const sound = (level: number) => nodes[0].port.onmessage?.({ data: new Float32Array(48000).fill(level) });
  return { track, stream, sources, sound, asked };
}

function recording(phone = new Phone()) {
  const done = new AbortController();
  const left = new AbortController();
  const started = vi.fn();
  const result = phone.recordMessage(done.signal, left.signal, started);
  return { done, left, started, result };
}

describe("recording a message", () => {
  beforeEach(() => void vi.useFakeTimers());

  test("the stop button keeps what was said and turns the microphone off", async () => {
    const browser = fakeBrowser();
    const { done, started, result } = recording();
    await vi.advanceTimersByTimeAsync(300);
    expect(started).toHaveBeenCalled();
    browser.sound(0.2);
    done.abort();

    const wav = (await result) as Blob;
    expect(wav.type).toBe("audio/wav");
    expect(wav.size).toBe(44 + 16000 * 2);
    expect(browser.track.stop).toHaveBeenCalled();
  });

  test("it stops by itself after ten seconds", async () => {
    const browser = fakeBrowser();
    const { result } = recording();
    await vi.advanceTimersByTimeAsync(300);
    browser.sound(0.2);
    await vi.advanceTimersByTimeAsync(MESSAGE_SECONDS * 1000);

    expect(await result).toBeInstanceOf(Blob);
    expect(browser.track.readyState).toBe("ended");
  });

  test.each([
    ["silent", 0.001],
    ["empty", null],
  ])("a %s recording is not kept", async (_, level) => {
    const browser = fakeBrowser();
    const { done, result } = recording();
    await vi.advanceTimersByTimeAsync(300);
    if (level !== null) browser.sound(level);
    done.abort();

    expect(await result).toBe("silent");
  });

  test("a refused microphone is reported", async () => {
    fakeBrowser(async () => Promise.reject(new Error("NotAllowedError")));
    const { started, result } = recording();

    expect(await result).toBe("refused");
    expect(started).not.toHaveBeenCalled();
  });

  test("leaving in the middle throws the recording away and turns the microphone off", async () => {
    const browser = fakeBrowser();
    const { left, result } = recording();
    await vi.advanceTimersByTimeAsync(300);
    browser.sound(0.2);
    left.abort();

    expect(browser.track.readyState).toBe("ended");
    expect(await result).toBeNull();
  });

  test("leaving while the phone is still asking leaves no microphone on", async () => {
    let allow = () => {};
    const stream: { current?: unknown } = {};
    const browser = fakeBrowser(() => new Promise((resolve) => (allow = () => resolve(stream.current))));
    stream.current = browser.stream;
    const { left, started, result } = recording();
    await vi.advanceTimersByTimeAsync(0);
    left.abort();
    allow();

    expect(await result).toBeNull();
    expect(browser.track.readyState).toBe("ended");
    expect(started).not.toHaveBeenCalled();
  });

  test("no whistle is listened for, unlike in a session", async () => {
    const heard = vi.spyOn(WhistleListener.prototype, "heard");
    const browser = fakeBrowser();
    const { done, result } = recording();
    await vi.advanceTimersByTimeAsync(300);
    browser.sound(0.2);
    done.abort();
    await result;
    expect(heard).not.toHaveBeenCalled();
    expect(browser.asked).toHaveBeenLastCalledWith({ audio: expect.objectContaining({ autoGainControl: true }) });

    const session = fakeBrowser();
    vi.stubGlobal("fetch", async () => new Response("line"));
    await new Phone(() => {}, fakeShelf().family).open();
    session.sound(0.2);
    expect(heard).toHaveBeenCalled();
    expect(session.asked).toHaveBeenLastCalledWith({ audio: expect.objectContaining({ autoGainControl: false }) });
  });
});

describe("playing a message in a session", () => {
  async function session(shelf: Partial<Shelf>) {
    const browser = fakeBrowser();
    const fetched = vi.fn(async () => new Response("line"));
    vi.stubGlobal("fetch", fetched);
    const phone = new Phone(undefined, fakeShelf(shelf).family);
    const tools: Tools = {
      say: (line, signal) => phone.say(line, signal),
      move: async () => {},
      wait: never,
      listen: vi.fn(never),
      plan: never,
      minutesLeft: () => 15,
      finished: () => {},
    };
    return { browser, fetched, phone, tools, coach: new Coach(tools, () => {}) };
  }

  test.each([
    ["no recording", { get: async () => undefined }, 1],
    ["a broken recording", { get: async () => clip("broken") }, 1],
    ["blocked storage", { get: blocked }, 1],
    ["a good recording", { get: async () => clip("hello") }, 2],
  ])("with %s the session goes on to the question", async (_, shelf, played) => {
    vi.useFakeTimers();
    const { browser, tools, coach, fetched } = await session(shelf);
    coach.send({ type: "choose", kind: "cooking" });
    await vi.advanceTimersByTimeAsync(5000);

    expect(tools.listen).toHaveBeenCalled();
    expect(browser.sources).toHaveLength(played);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  test.each([{ type: "stop" }, { type: "whistle" }] as const)("a $type cuts the message off at once", async (event) => {
    vi.useFakeTimers();
    const { browser, coach } = await session({ get: async () => clip("hello") });
    coach.send({ type: "choose", kind: "cooking" });
    await vi.advanceTimersByTimeAsync(100);
    expect(browser.sources).toHaveLength(1);
    coach.send(event);
    await vi.advanceTimersByTimeAsync(0);

    expect(browser.sources[0].stop).toHaveBeenCalled();
  });
});
