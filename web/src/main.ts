import "@fontsource/baloo-thambi-2/tamil-500.css";
import "@fontsource/baloo-thambi-2/tamil-700.css";
import "@fontsource/baloo-thambi-2/latin-500.css";
import "@fontsource/baloo-thambi-2/latin-700.css";
import "./style.css";
import lines from "../../shared/lines.json";
import { getPlan, sendAnswer } from "./api";
import { MESSAGE_SECONDS, pause, Phone, playMessage } from "./audio";
import { Coach } from "./coach";
import { Diary } from "./diary";
import { FAMILY_LINES, WAIT_SECONDS, type FamilyLine, type Kind, type State } from "./engine";
import { Family } from "./family";
import { showMove } from "./figures";
import { linked } from "./signals";
import { FAMILY, KINDS, MESSAGES, MOVES, REPLIES, WORDS, type Words } from "./words";

const app = document.querySelector<HTMLElement>("#app")!;
const diary = new Diary(localStorage);
const family = new Family();
let phone: Phone | null = null;
let stopFigure = () => {};
let thinking = false;
let lastLine = "ask_start";

const coach = new Coach(
  {
    say: (line, signal) => phone!.say(line, signal),
    move: (move, seconds, signal) => phone!.move(move, seconds, signal),
    wait: pause,
    listen: async (question, signal) => {
      const clip = await phone!.record(signal);
      if (!clip) return null;
      thinking = true;
      render();
      const heard = await sendAnswer(clip, question, signal);
      thinking = false;
      return heard;
    },
    plan: (kind, soreness, said) => getPlan(kind, soreness, said, diary.lastMoves()),
    minutesLeft: () => diary.minutesLeft(),
    finished: ({ kind, setsDone, sets }) => {
      const strength = kind !== "steps" ? sets.slice(0, setsDone).map((set) => set.move) : [];
      if (kind) diary.record(kind, setsDone, sets.length, strength);
    },
  },
  () => {
    thinking = false;
    render();
  },
);
type Child = Node | string | false | null | undefined;
function h(tag: string, attributes: Record<string, string | (() => void)> = {}, ...children: Child[]): HTMLElement {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (typeof value === "function") {
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        value();
      });
    } else element.setAttribute(name, value);
  }
  element.append(...children.filter((child): child is Node | string => Boolean(child)));
  return element;
}

const both = ([tamil, english]: Words, tag = "span") =>
  h(tag, { class: "both" }, h("span", { lang: "ta" }, tamil), h("small", { lang: "en" }, english));
const button = (words: Words, action: () => void, look = "") =>
  h("button", { class: look, type: "button", onclick: action }, both(words));

function caption(): Words {
  const { state, doing } = coach;
  if (doing.what === "saying") {
    // A family message has no written line, so the question that follows it is shown.
    if (doing.line in lines) lastLine = doing.line;
    else if (state.screen === "asking") lastLine = `ask_${state.question}`;
  }
  const line = lines[lastLine as keyof typeof lines];
  return [line["ta-IN"], line.en];
}
function status(): HTMLElement {
  const { what } = coach.doing;
  const words = thinking ? WORDS.thinking : what === "listening" ? WORDS.listening : !coach.voiceWorks && WORDS.buttonsOnly;
  const look = what === "listening" && !thinking ? "status live" : "status";
  return h("div", { class: look, role: "status" }, words && both(words));
}

/** A chain kolam. Each loop goes around one set, and closes when it is done. */
function kolam(state: State): HTMLElement {
  const wide = 40;
  const count = state.sets.length;
  const wave = (side: number) =>
    "M0 30" + state.sets.map((_, i) => `Q${i * wide + wide / 2} ${30 + side * (i % 2 ? -44 : 44)} ${(i + 1) * wide} 30`).join("");
  const dots = state.sets.map((_, i) => `<circle cx="${i * wide + wide / 2}" cy="30" r="3.5"/>`).join("");
  const holder = h("div", { class: "kolam", role: "img", "aria-label": `${state.setsDone} / ${count}` });
  holder.innerHTML =
    `<svg viewBox="-4 2 ${count * wide + 8} 56">${dots}` +
    [1, -1].map((side) => `<path class="faint" d="${wave(side)}"/><path class="drawn" pathLength="1" d="${wave(side)}"/>`).join("") +
    "</svg>";
  return holder;
}

// The Family voice screen. Null while it is closed.
let voices: {
  saved: Partial<Record<FamilyLine, boolean>>;
  recording?: { line: FamilyLine; since?: number };
  note?: { line: FamilyLine; words: Words };
  /** Aborted on leaving, so nothing on this screen goes on behind the welcome screen. */
  left: AbortController;
} | null = null;
let recordingDone = new AbortController();
let playing = new AbortController();

async function openFamily(): Promise<void> {
  const view: NonNullable<typeof voices> = { saved: {}, left: new AbortController() };
  voices = view;
  render();
  for (const line of FAMILY_LINES) view.saved[line] = Boolean(await family.read(line));
  render();
}

function closeFamily(): void {
  voices?.left.abort();
  voices = null;
  render();
}

async function record(line: FamilyLine): Promise<void> {
  const view = voices!;
  if (view.recording) return;
  playing.abort();
  recordingDone = new AbortController();
  view.note = undefined;
  view.recording = { line };
  render();
  try {
    const clip = await new Phone().recordMessage(recordingDone.signal, view.left.signal, () => {
      view.recording = { line, since: Date.now() };
      render();
    });
    if (clip === "refused" || clip === "silent") view.note = { line, words: FAMILY[clip] };
    else if (clip) {
      await family.save(line, clip);
      view.saved[line] = true;
    }
  } catch (error) {
    console.error("Could not keep a family message", error);
    view.note = { line, words: FAMILY.notSaved };
  }
  view.recording = undefined;
  render();
}

async function play(line: FamilyLine): Promise<void> {
  const view = voices!;
  playing.abort();
  playing = new AbortController();
  view.note = undefined;
  render();
  await playMessage(line, linked([playing.signal, view.left.signal])).catch((error) => {
    console.error("Could not play a family message", error);
    view.note = { line, words: FAMILY.notPlayed };
    render();
  });
}

async function remove(line: FamilyLine): Promise<void> {
  const view = voices!;
  playing.abort();
  view.note = undefined;
  try {
    await family.delete(line);
    view.saved[line] = false;
  } catch (error) {
    console.error("Could not delete a family message", error);
    view.note = { line, words: FAMILY.notDeleted };
  }
  render();
}

function familyScreen({ saved, recording, note }: NonNullable<typeof voices>): Child[] {
  const back = button(WORDS.again, closeFamily, "quiet");
  if (recording) {
    const status = recording.since ? FAMILY.speak : WORDS.thinking;
    return [
      both(MESSAGES[recording.line], "h2"),
      h("div", { class: recording.since ? "status live" : "status", role: "status" }, both(status)),
      h("div", { class: "clock" }),
      button(WORDS.stop, () => recordingDone.abort(), "stop"),
      back,
    ];
  }
  const messages = FAMILY_LINES.map((line) =>
    h(
      "section",
      { class: "message" },
      both(MESSAGES[line], "h3"),
      saved[line]
        ? h(
            "div",
            { class: "row" },
            button(FAMILY.play, () => play(line), "main"),
            button(FAMILY.redo, () => record(line)),
            button(FAMILY.delete, () => remove(line), "warn"),
          )
        : button(FAMILY.record, () => record(line)),
      note?.line === line && h("p", { class: "note", role: "alert" }, both(note.words)),
    ),
  );
  return [both(FAMILY.title, "h2"), both(FAMILY.private, "p"), ...messages, back];
}

function welcome(): HTMLElement[] {
  return [
    h("header", {}, both(WORDS.title, "h1"), both(WORDS.promise, "p")),
    h("button", { class: "main huge", type: "button", onclick: open }, both(WORDS.start)),
    button(FAMILY.title, openFamily, "quiet"),
    h("footer", {}, both(WORDS.doctor, "p"), both(WORDS.microphone, "p"), both(WORDS.notAlarm, "p")),
  ];
}

function screen(state: State): Child[] {
  const reply = (question: keyof typeof REPLIES) =>
    REPLIES[question].map(([meaning, words, tone]) =>
      button(words, () => coach.send({ type: "heard", question, meaning, text: "" }), tone),
    );
  const stop = button(WORDS.stop, () => coach.send({ type: "stop" }), "stop");
  const whistled = state.kind !== "steps" && button(WORDS.whistled, () => coach.send({ type: "whistle" }), "quiet");
  const spoken = both(caption(), "h2");

  switch (state.screen) {
    case "home": {
      const kinds = (["cooking", "steps", "free"] as Kind[]).map((kind) =>
        button(KINDS[kind], () => coach.send({ type: "choose", kind }), `kind ${kind}`),
      );
      const speak = coach.doing.what === "nothing" && button(WORDS.speak, () => coach.send({ type: "open" }), "quiet");
      const cooker = phone?.hears && both(WORDS.waitingForWhistle, "p");
      return [both(caption(), "h2"), h("div", { class: "choices" }, ...kinds), cooker, status(), speak];
    }
    case "asking":
      return [
        state.sets.length > 0 && kolam(state),
        spoken,
        status(),
        h("div", { class: "choices" }, ...reply(state.question as keyof typeof REPLIES)),
        h("div", { class: "row" }, whistled, stop),
      ];
    case "planning":
      return [spoken, status()];
    case "waiting":
      return [
        h("div", { class: "clock" }),
        both(WORDS.minutesLeft, "h2"),
        button(WORDS.startNow, () => coach.send({ type: "heard", question: "steps_when", meaning: "now", text: "" }), "main"),
        stop,
      ];
    case "moving":
      return [
        kolam(state),
        h("div", { class: "figure" }),
        both(MOVES[state.sets[state.setsDone].move], "h2"),
        h("div", { class: "clock" }),
        h("div", { class: "row" }, whistled, both(WORDS.tapToStop, "p")),
      ];
    case "resting":
      return [kolam(state), both(WORDS.rest, "h2"), h("div", { class: "clock" }), stop];
    case "paused":
      return [spoken, status(), ...reply("ready"), stop];
    case "ended":
      return [state.sets.length > 0 && kolam(state), spoken, button(WORDS.again, () => coach.send({ type: "open" }), "main")];
  }
}

let shown = "";
function render(): void {
  const { state, doing } = coach;
  document.body.dataset.screen = phone ? state.screen : voices ? "family" : "welcome";
  const live = voices ? Boolean(voices.recording?.since) : doing.what === "listening" && !thinking;
  document.body.classList.toggle("live", live);
  const now = JSON.stringify([!phone, state, doing, thinking, coach.voiceWorks, voices]);
  if (now === shown) return;
  shown = now;

  stopFigure();
  stopFigure = () => {};
  const children = phone ? screen(state) : voices ? familyScreen(voices) : welcome();
  app.replaceChildren(...children.filter((child): child is Node => child instanceof Node));
  const figure = app.querySelector(".figure");
  if (figure) stopFigure = showMove(figure, state.sets[state.setsDone].move);
  tick();
}

function tick(): void {
  const { state, doing } = coach;
  const running = doing.what === "moving" || doing.what === "waiting" ? doing : null;
  const passed = running ? Math.min(running.seconds, (Date.now() - running.since) / 1000) : 0;
  const clock = app.querySelector(".clock");
  if (voices) {
    const since = voices.recording?.since;
    if (clock) clock.textContent = since ? String(Math.max(0, Math.ceil(MESSAGE_SECONDS - (Date.now() - since) / 1000))) : "";
    return;
  }
  if (clock) {
    const planned = state.screen === "waiting" ? WAIT_SECONDS : 0;
    const left = Math.ceil(running ? running.seconds - passed : planned);
    clock.textContent = left > 99 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : left ? String(left) : "";
  }
  const share = doing.what === "moving" && running ? passed / running.seconds : 0;
  const progress = state.sets.length ? Math.min(1, (state.setsDone + share) / state.sets.length) : 0;
  for (const line of app.querySelectorAll<SVGPathElement>(".drawn")) line.style.strokeDashoffset = String(1 - progress);
}
setInterval(tick, 250);

async function open(): Promise<void> {
  if (phone) return;
  const opened = new Phone(() => {
    if (coach.state.kind !== "steps" || coach.state.screen === "home") coach.send({ type: "whistle" });
  });
  phone = opened;
  render();
  await opened.open();
  void keepScreenOn();
  coach.send({ type: "open" });
}

async function keepScreenOn(): Promise<void> {
  try {
    await navigator.wakeLock?.request("screen");
  } catch {
    // Some phones refuse, for example when the battery is low.
  }
}

document.addEventListener("visibilitychange", () => {
  if (phone && document.visibilityState === "visible") void keepScreenOn();
});
document.body.addEventListener("click", () => {
  if (coach.state.screen === "moving") coach.send({ type: "stop" });
});

render();
