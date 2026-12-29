import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { MESSAGE_SECONDS, Phone, playMessage } from "../src/audio";
import { Coach, type Tools } from "../src/coach";
import { browserShelf, Family, type Shelf } from "../src/family";
import { hasVoice } from "../src/sound";
import { WhistleListener } from "../src/whistle";
import { chunks, fan, mix, talk, whistle } from "./noises";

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
  const audio = { state: "running", resume: vi.fn(async () => {}), oscillators: 0 };
  const track = { readyState: "live", stop: vi.fn(() => void (track.readyState = "ended")) };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
  const nodes: { port: { onmessage: ((event: { data: Float32Array }) => void) | null } }[] = [];
  const sources: { start: () => void; stop: ReturnType<typeof vi.fn> }[] = [];
  const node = () => ({ connect: (to: unknown) => to, start: () => {}, stop: vi.fn() });
  vi.stubGlobal(
    "AudioContext",
    class {
      get state() {
        return audio.state;
      }
      sampleRate = 48000;
      currentTime = 0;
      destination = {};
      audioWorklet = { addModule: async () => {} };
      resume = () => audio.resume();
      close = async () => {};
      createOscillator = () => (audio.oscillators++, { ...node(), frequency: { value: 0 } });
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
  const send = (chunk: Float32Array) => nodes[0].port.onmessage?.({ data: chunk });
  return { track, stream, sources, sound, send, asked, audio };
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
    // Nothing listens while she records. The finished clip is checked afterwards.
    expect(heard).not.toHaveBeenCalled();
    done.abort();
    await result;
    heard.mockClear();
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

/** A session phone with the sound files stubbed. */
async function sessionPhone(fetched: () => Promise<Response> = async () => new Response("line")) {
  const browser = fakeBrowser();
  vi.stubGlobal("fetch", vi.fn(fetched));
  const phone = new Phone(() => {}, fakeShelf().family);
  return { browser, phone };
}
const stop = () => new AbortController().signal;

describe("a sound file that stalls or fails", () => {
  beforeEach(() => void vi.useFakeTimers());

  test("delays a line by about three seconds and no more, and is tried again later", async () => {
    let stalled = true;
    const { browser, phone } = await sessionPhone(() => (stalled ? never() : Promise.resolve(new Response("line"))));
    const done = vi.fn();
    void phone.say("ask_hurts", stop()).then(done);
    await vi.advanceTimersByTimeAsync(2900);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toHaveBeenCalledWith(false);
    expect(browser.sources).toHaveLength(0);

    stalled = false;
    void phone.say("ask_hurts", stop());
    await vi.advanceTimersByTimeAsync(100);
    expect(browser.sources).toHaveLength(1);
  });

  test("a failed load is not kept", async () => {
    let offline = true;
    const { browser, phone } = await sessionPhone(async () =>
      offline ? Promise.reject(new TypeError("offline")) : new Response("line"),
    );
    await expect(phone.say("ask_hurts", stop())).rejects.toThrow("offline");

    offline = false;
    void phone.say("ask_hurts", stop());
    await vi.advanceTimersByTimeAsync(100);
    expect(browser.sources).toHaveLength(1);
  });

  test("Stop does not wait for a stalled file", async () => {
    const { phone } = await sessionPhone(never);
    const stopped = new AbortController();
    const done = vi.fn();
    void phone.say("ask_hurts", stopped.signal).then(done);
    await vi.advanceTimersByTimeAsync(100);
    stopped.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledWith(false);
  });
});

describe("after the page has been away", () => {
  beforeEach(() => void vi.useFakeTimers());

  test("ticks, counts and lines are skipped, not queued, while the sound is stopped", async () => {
    const { browser, phone } = await sessionPhone();
    await phone.open();
    browser.audio.state = "suspended";

    void phone.move("heel_drops", 9, stop());
    void phone.move("easy_steps", 9, stop());
    await vi.advanceTimersByTimeAsync(9500);
    void phone.say("ask_ready", stop());
    await vi.advanceTimersByTimeAsync(3000);

    expect(browser.sources).toHaveLength(0);
    expect(browser.audio.oscillators).toBe(0);
    expect(browser.audio.resume).toHaveBeenCalled();
  });

  test("the sound is resumed and a lost microphone opened again", async () => {
    const { browser, phone } = await sessionPhone();
    await phone.open();
    browser.track.readyState = "ended";
    browser.audio.state = "suspended";
    browser.audio.resume.mockImplementation(async () => {
      browser.audio.state = "running";
    });
    browser.asked.mockImplementation(async () => {
      browser.track.readyState = "live";
      return browser.stream;
    });

    await phone.wake();
    expect(browser.audio.state).toBe("running");
    expect(browser.asked).toHaveBeenCalledTimes(2);
    expect(phone.hears).toBe(true);

    await phone.wake();
    expect(browser.asked).toHaveBeenCalledTimes(2);
  });

  test("a sound that will not resume is not waited for", async () => {
    const { browser, phone } = await sessionPhone();
    browser.audio.state = "interrupted";
    browser.audio.resume.mockImplementation(never);
    const done = vi.fn();
    void phone.wake().then(done);
    await vi.advanceTimersByTimeAsync(600);
    expect(done).toHaveBeenCalled();
  });

  test("a refused microphone is not asked for again, and a closed phone stays closed", async () => {
    const browser = fakeBrowser(async () => Promise.reject(new Error("NotAllowedError")));
    vi.stubGlobal("fetch", async () => new Response("line"));
    const phone = new Phone(() => {}, fakeShelf().family);
    await phone.open();
    await phone.wake();
    expect(browser.asked).toHaveBeenCalledTimes(1);

    phone.close();
    await phone.wake();
    expect(browser.asked).toHaveBeenCalledTimes(1);
  });
});

test("closing the session phone turns the microphone off and stops it listening", async () => {
  const heard = vi.spyOn(WhistleListener.prototype, "heard");
  const { browser, phone } = await sessionPhone();
  await phone.open();
  phone.close();

  expect(browser.track.readyState).toBe("ended");
  browser.sound(0.2);
  expect(heard).not.toHaveBeenCalled();
});

describe("a family message that sounds like the cooker", () => {
  beforeEach(() => void vi.useFakeTimers());

  async function recorded(noise: (t: number) => number) {
    const browser = fakeBrowser();
    const { done, result } = recording();
    await vi.advanceTimersByTimeAsync(300);
    for (const [chunk] of chunks(noise, 6, 48000, 4800)) browser.send(chunk);
    done.abort();
    return result;
  }

  test("is not saved", async () => {
    expect(await recorded(mix([0.2, whistle(1, 5)], [0.01, fan()]))).toBe("whistle");
  });

  test("talking is kept", async () => {
    expect(await recorded(mix([0.4, talk()]))).toBeInstanceOf(Blob);
  });
});

describe("an iPhone on silent", () => {
  beforeEach(() => void vi.useFakeTimers());

  function withAudioSession() {
    const types: string[] = [];
    const browser = fakeBrowser();
    const session = { type: "auto" };
    vi.stubGlobal("navigator", { ...navigator, audioSession: session });
    browser.asked.mockImplementation(async () => (types.push(session.type), browser.stream));
    return { browser, session, types };
  }

  test("a message played with no microphone uses playback, and auto is set before the microphone is asked for", async () => {
    const { session, types } = withAudioSession();
    void playMessage("family_hello", stop(), fakeShelf({ get: async () => clip("hello") }).family);
    await vi.advanceTimersByTimeAsync(10);
    expect(session.type).toBe("playback");

    const { done, result } = recording();
    await vi.advanceTimersByTimeAsync(300);
    done.abort();
    await result;
    expect(types).toEqual(["auto"]);
  });
});

describe("the Family voice screen's storage", () => {
  test("no message and a message that cannot be read are told apart", async () => {
    expect(await fakeShelf().family.find("family_hello")).toBe("none");
    expect(await fakeShelf({ get: async () => "text" }).family.find("family_hello")).toBe("unreadable");
    expect(await fakeShelf({ get: blocked }).family.find("family_hello")).toBe("unreadable");
    expect(await new Family().find("family_hello")).toBe("none");
  });

  test.each([
    ["no longer there", async () => undefined],
    ["unreadable", blocked],
  ])("playing a message that is %s reports it", async (_, get) => {
    fakeBrowser();
    await expect(playMessage("family_hello", stop(), fakeShelf({ get }).family)).rejects.toThrow("could not be read");
  });

  test("playback is left to finish before the speaker is closed", async () => {
    vi.useFakeTimers();
    const browser = fakeBrowser();
    const done = vi.fn();
    void playMessage("family_hello", stop(), fakeShelf({ get: async () => clip("hello") }).family).then(done);
    // The stand-in sound is two seconds long.
    await vi.advanceTimersByTimeAsync(2100);
    expect(browser.sources).toHaveLength(1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(done).toHaveBeenCalled();
  });

  test("tapping to stop ends playback at once", async () => {
    vi.useFakeTimers();
    const browser = fakeBrowser();
    const stopped = new AbortController();
    const done = vi.fn();
    void playMessage("family_hello", stopped.signal, fakeShelf({ get: async () => clip("hello") }).family).then(done);
    await vi.advanceTimersByTimeAsync(100);
    stopped.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(browser.sources[0].stop).toHaveBeenCalled();
    expect(done).toHaveBeenCalled();
  });

  /** An IndexedDB where opening or writing can be slow. */
  function slowDatabase(opens: boolean) {
    const transaction = { oncomplete: null as null | (() => void), onabort: null as null | (() => void), abort: vi.fn(), error: null, objectStore: () => ({ put: () => ({}), delete: () => ({}) }) };
    transaction.abort.mockImplementation(() => transaction.onabort?.());
    const database = { transaction: vi.fn(() => transaction), close: vi.fn() };
    const request = { result: database, onsuccess: null as null | (() => void) };
    vi.stubGlobal("indexedDB", {
      open: () => {
        if (opens) queueMicrotask(() => request.onsuccess?.());
        return request;
      },
    });
    return { transaction, database, request };
  }

  test.each(["save", "delete"] as const)("a %s that takes too long is cancelled", async (write) => {
    vi.useFakeTimers();
    const { transaction } = slowDatabase(true);
    const family = new Family(browserShelf);
    const result = expect(
      write === "save" ? family.save("family_hello", clip("x")) : family.delete("family_hello"),
    ).rejects.toThrow("too slow");
    await vi.advanceTimersByTimeAsync(5100);
    await result;
    expect(transaction.abort).toHaveBeenCalled();
  });

  test("a database that opens too late is not written to", async () => {
    vi.useFakeTimers();
    const { database, request } = slowDatabase(false);
    const result = expect(new Family(browserShelf).save("family_hello", clip("x"))).rejects.toThrow("too slow");
    await vi.advanceTimersByTimeAsync(5100);
    await result;
    request.onsuccess?.();
    await vi.advanceTimersByTimeAsync(0);

    expect(database.transaction).not.toHaveBeenCalled();
    expect(database.close).toHaveBeenCalled();
  });

  test("a write already under way that still succeeds is not called a failure", async () => {
    vi.useFakeTimers();
    const { transaction } = slowDatabase(true);
    transaction.abort.mockImplementation(() => {
      throw new Error("InvalidStateError");
    });
    const saved = new Family(browserShelf).save("family_hello", clip("x"));
    await vi.advanceTimersByTimeAsync(5100);
    transaction.oncomplete?.();
    await expect(saved).resolves.toBeUndefined();
  });
});

test("the error note's English line has enough contrast to read", () => {
  const css = readFileSync("src/style.css", "utf8");
  const color = (name: string) => css.match(new RegExp(`--${name}: #([0-9a-f]{6})`))![1];
  const light = (hex: string) => {
    const [r, g, b] = [0, 2, 4].map((at) => {
      const value = parseInt(hex.slice(at, at + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  // At full strength, not the faded look other English lines have.
  expect(css).toMatch(/\.note \.both > small \{ opacity: 1; \}/);
  expect((light(color("rice")) + 0.05) / (light(color("kumkum")) + 0.05)).toBeGreaterThanOrEqual(4.5);
});

describe("with the cooker switched off", () => {
  beforeEach(() => void vi.useFakeTimers());

  const cooker = () => mix([0.2, whistle(1, 6)], [0.01, fan()]);

  async function session(on: boolean) {
    const browser = fakeBrowser();
    vi.stubGlobal("fetch", async () => new Response("line"));
    const whistled = vi.fn();
    const phone = new Phone(whistled, fakeShelf().family);
    phone.listensForCooker = on;
    await phone.open();
    /** Sends a stretch of a noise through the microphone. */
    const hear = (noise: (t: number) => number, from: number, to: number) => {
      for (const [chunk, at] of chunks(noise, to, 48000, 4800)) if (at > from) browser.send(chunk);
    };
    return { browser, phone, whistled, hear };
  }

  test("a whistle is heard when it is on", async () => {
    const { whistled, hear } = await session(true);
    hear(cooker(), 0, 7);
    expect(whistled).toHaveBeenCalledTimes(1);
  });

  test("no sound is checked for a whistle", async () => {
    const heard = vi.spyOn(WhistleListener.prototype, "heard");
    const { whistled, hear } = await session(false);
    hear(cooker(), 0, 7);
    expect(heard).not.toHaveBeenCalled();
    expect(whistled).not.toHaveBeenCalled();
  });

  test("switching off in the middle of a whistle stops it counting", async () => {
    const { phone, whistled, hear } = await session(true);
    hear(cooker(), 0, 1.5);
    phone.listensForCooker = false;
    hear(cooker(), 1.5, 7);
    expect(whistled).not.toHaveBeenCalled();
  });

  test("switching on again does not fire on a whistle that began while it was off", async () => {
    const { phone, whistled, hear } = await session(false);
    hear(cooker(), 0, 3);
    phone.listensForCooker = true;
    hear(cooker(), 3, 7);
    expect(whistled).not.toHaveBeenCalled();
  });

  test("what was heard just before the switch is forgotten", async () => {
    const { phone, whistled, hear } = await session(true);
    // Most of what is needed to be certain of a whistle.
    hear(cooker(), 0, 2);
    phone.listensForCooker = false;
    phone.listensForCooker = true;
    hear(cooker(), 2, 7);
    expect(whistled).not.toHaveBeenCalled();
  });

  test("switching on again works at once for the next whistle", async () => {
    const { phone, whistled, hear } = await session(false);
    hear(cooker(), 0, 7);
    phone.listensForCooker = true;
    hear(mix([0.2, whistle(3, 8)], [0.01, fan()]), 0, 9);
    expect(whistled).toHaveBeenCalledTimes(1);
  });

  test("an answer being recorded carries on through the switch", async () => {
    const { browser, phone } = await session(true);
    const answer = phone.record(new AbortController().signal);
    await vi.advanceTimersByTimeAsync(300);
    browser.sound(0.2);
    phone.listensForCooker = false;
    browser.sound(0.2);
    phone.listensForCooker = true;
    await vi.advanceTimersByTimeAsync(8000);
    expect((await answer)?.size).toBe(44 + 2 * 16000 * 2);
  });
});
