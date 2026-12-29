// Decides what happens next. It makes no sound and calls no server, so every
// path can be tested without a phone, a cooker or a meal.

import safeList from "../../shared/moves.json";

export type Kind = "cooking" | "free" | "steps";
export type Question = "start" | "hurts" | "steps_when" | "set_end" | "ready";
export type Soreness = "sore_knee" | "sore_shoulder";
export type Meaning =
  | "five_minutes" | "eaten" | "free"
  | "fine" | Soreness
  | "now" | "later"
  | "done" | "tired" | "ready"
  | "pain" | "dizzy" | "stop" | "unclear";
export type End = "finished" | "tired" | "pain" | "dizzy" | "stopped" | "unclear" | "limit";
export const FAMILY_LINES = ["family_hello", "family_well_done"] as const;
export type FamilyLine = (typeof FAMILY_LINES)[number];
export type TimerName = "wait" | "set" | "rest" | "stove" | "give_up";
export type Screen = "home" | "asking" | "planning" | "waiting" | "moving" | "resting" | "paused" | "ended";

export interface MoveSet {
  move: string;
  seconds: number;
}

export interface State {
  screen: Screen;
  kind?: Kind;
  question?: Question;
  askedAgain: boolean;
  sets: MoveSet[];
  setsDone: number;
  easy: boolean;
  end?: End;
  /** A question the whistle cut off. It is asked again before anything else. */
  pending?: Question;
  /** The sore spot, when moves were left out because of it. */
  leftOut?: Soreness;
  /** The page is out of sight. */
  away?: boolean;
  /** A set was cut short by that, so she is asked if she is ready when she returns. */
  cut?: boolean;
}

export type Event =
  | { type: "open" }
  | { type: "choose"; kind: Kind }
  | { type: "heard"; question: Question; meaning: Meaning; text: string }
  | { type: "planned"; sets: MoveSet[] }
  | { type: "timer"; name: TimerName }
  | { type: "whistle" }
  | { type: "stop" }
  | { type: "hidden" }
  | { type: "shown" };

export type Effect =
  | { do: "say"; lines: string[] }
  | { do: "listen"; question: Question }
  | { do: "plan"; kind: Kind; soreness: Soreness | null; said: string }
  | { do: "timer"; name: TimerName; seconds: number }
  | { do: "move"; move: string; seconds: number };

export interface Step {
  state: State;
  /** Left out when the event changes nothing. */
  effects?: Effect[];
}

export const WAIT_SECONDS = 15 * 60;
const REST_SECONDS = 20;
const STOVE_SECONDS = 20;
const GIVE_UP_SECONDS = 5 * 60;
const EASY_SHARE = 2 / 3;

const say = (...lines: string[]): Effect => ({ do: "say", lines });

export const begin = (): State => ({ screen: "home", askedAgain: false, sets: [], setsDone: 0, easy: false });

export function next(state: State, event: Event, minutesLeft: number): Step {
  if (event.type === "hidden") {
    if (state.screen === "moving") return cutShort(state);
    return { state: state.away ? state : { ...state, away: true } };
  }
  if (event.type === "shown") {
    if (!state.away) return { state };
    const back = { ...state, away: false, cut: false };
    return state.cut ? ask(back, "ready") : { state: back };
  }
  const step = decide(state, event, minutesLeft);
  if (!state.away || step.state === state) return step;
  // No set starts, so none is counted, while nobody can see it.
  return step.state.screen === "moving" ? cutShort(step.state) : { ...step, state: { ...step.state, away: true } };
}

function cutShort(state: State): Step {
  return { state: { ...state, screen: "paused", question: undefined, away: true, cut: true }, effects: [] };
}

function decide(state: State, event: Exclude<Event, { type: "hidden" | "shown" }>, minutesLeft: number): Step {
  const idle = state.screen === "home" || state.screen === "ended";
  switch (event.type) {
    case "open":
      return idle ? ask(begin(), "start") : { state };
    case "choose":
      return idle ? start(event.kind, minutesLeft) : { state };
    case "stop":
      return idle ? { state } : finish(state, "stopped");
    case "whistle":
      return whistle(state, minutesLeft);
    case "planned":
      if (state.screen !== "planning") return { state };
      return event.sets.length ? move({ ...state, sets: event.sets }) : finish(state, "stopped");
    case "timer":
      return timer(state, event.name);
    case "heard":
      return heard(state, event, minutesLeft);
  }
}

function start(kind: Kind, minutesLeft: number): Step {
  const state = { ...begin(), kind };
  if (minutesLeft < safeList.sessions[kind].minutes) return finish(state, "limit");
  // family_ lines are recorded at home. The phone skips one that has no recording.
  return ask(state, kind === "steps" ? "steps_when" : "hurts", "family_hello");
}

function ask(state: State, question: Question, ...before: string[]): Step {
  const screen = question === "start" ? "home" : question === "ready" ? "paused" : "asking";
  return {
    state: { ...state, screen, question, askedAgain: false },
    effects: [say(...before, `ask_${question}`), { do: "listen", question }],
  };
}

function move(state: State): Step {
  const set = state.sets[state.setsDone];
  const seconds = state.easy ? Math.round(set.seconds * EASY_SHARE) : set.seconds;
  return {
    state: { ...state, screen: "moving", question: undefined, cut: false },
    effects: [say(`move_${set.move}`), { do: "move", move: set.move, seconds }],
  };
}

function finish(state: State, end: End): Step {
  // A family's praise would be wrong after pain, dizziness or a session cut short.
  const praise = end === "finished" || end === "tired" ? ["family_well_done"] : [];
  return { state: { ...state, screen: "ended", question: undefined, end, cut: false }, effects: [say(`end_${end}`, ...praise)] };
}

function whistle(state: State, minutesLeft: number): Step {
  if (state.screen === "home") return start("cooking", minutesLeft);
  if (state.screen === "ended" || state.screen === "waiting") return { state };
  // An unanswered question may be about pain, so it must not be lost.
  const pending = state.screen === "asking" ? state.question : state.pending;
  return {
    state: { ...state, screen: "paused", question: undefined, pending, cut: false },
    effects: [say("check_stove"), { do: "timer", name: "stove", seconds: STOVE_SECONDS }],
  };
}

function timer(state: State, name: TimerName): Step {
  if (name === "wait" && state.screen === "waiting") return ask(state, "hurts", "steps_time");
  if (name === "rest" && state.screen === "resting") return move(state);
  if (name === "stove" && state.screen === "paused") return ask(state, "ready");
  if (name === "give_up" && state.screen === "paused") return finish(state, "stopped");
  if (name === "give_up" && state.screen === "asking" && state.askedAgain) return finish(state, "unclear");
  if (name === "set" && state.screen === "moving") {
    const after = { ...state, setsDone: state.setsDone + 1 };
    return after.setsDone === after.sets.length ? finish(after, "finished") : ask(after, "set_end");
  }
  return { state };
}

function heard(state: State, event: Extract<Event, { type: "heard" }>, minutesLeft: number): Step {
  // Buttons can answer before the coach has finished asking.
  const early =
    (event.question === "ready" && state.screen === "paused") ||
    (event.question === "steps_when" && state.screen === "waiting" && event.meaning === "now");
  if (!early && event.question !== state.question) return { state };

  switch (event.meaning) {
    case "pain":
    case "dizzy":
      return finish(state, event.meaning);
    case "stop":
      return state.question === "start" ? stayHome(state) : finish(state, "stopped");
    case "unclear":
      return unclear(state);
    case "five_minutes":
      return start("cooking", minutesLeft);
    case "eaten":
      return start("steps", minutesLeft);
    case "free":
      return start("free", minutesLeft);
    case "now":
      return ask(state, "hurts");
    case "later":
      return {
        state: { ...state, screen: "waiting", question: undefined },
        effects: [say("waiting"), { do: "timer", name: "wait", seconds: WAIT_SECONDS }],
      };
    case "fine":
      return plan(state, null, event.text);
    case "sore_knee":
    case "sore_shoulder":
      return plan(state, event.meaning, event.text);
    case "done":
      return move(state);
    case "tired":
      if (state.easy) return finish(state, "tired");
      return {
        state: { ...state, screen: "resting", question: undefined, easy: true },
        effects: [say("rest"), { do: "timer", name: "rest", seconds: REST_SECONDS }],
      };
    case "ready":
      if (state.pending) return ask({ ...state, pending: undefined }, state.pending);
      return state.sets.length ? move(state) : ask(state, "hurts");
  }
}

function plan(state: State, soreness: Soreness | null, said: string): Step {
  const avoided = soreness ? safeList.avoid[soreness] : [];
  const removes = safeList.sessions[state.kind!].moves.some((move) => avoided.includes(move));
  return {
    state: { ...state, screen: "planning", question: undefined, leftOut: removes ? soreness! : undefined },
    effects: [say(soreness ? "go_gentle" : "lets_go"), { do: "plan", kind: state.kind!, soreness, said }],
  };
}

function unclear(state: State): Step {
  const question = state.question;
  if (!question || question === "start") return stayHome(state);
  if (!state.askedAgain) {
    return {
      state: { ...state, askedAgain: true },
      effects: [say("ask_again", `ask_${question}`), { do: "listen", question }],
    };
  }
  // She may be away from the phone, so the question and its buttons stay for a while.
  return { state, effects: [{ do: "timer", name: "give_up", seconds: GIVE_UP_SECONDS }] };
}

const stayHome = (state: State): Step => ({ state: { ...state, question: undefined }, effects: [] });
