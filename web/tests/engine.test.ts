import { describe, expect, test } from "vitest";
import { begin, next, type Effect, type Event, type Meaning, type State } from "../src/engine";

const SETS = [
  { move: "heel_drops", seconds: 30 },
  { move: "wall_push_ups", seconds: 30 },
];

function play(events: Event[], minutesLeft = 15, from: State = begin()): { state: State; effects: Effect[] } {
  let state = from;
  let effects: Effect[] = [];
  for (const event of events) {
    const step = next(state, event, minutesLeft);
    state = step.state;
    effects = step.effects ?? [];
  }
  return { state, effects };
}

const heard = (question: NonNullable<State["question"]>, meaning: Meaning, text = ""): Event => ({
  type: "heard",
  question,
  meaning,
  text,
});
const said = (effects: Effect[]) => effects.flatMap((effect) => (effect.do === "say" ? effect.lines : []));
const has = (effects: Effect[], name: Effect["do"]) => effects.some((effect) => effect.do === name);

const COOKING: Event[] = [{ type: "choose", kind: "cooking" }];
const PLANNED: Event[] = [...COOKING, heard("hurts", "fine"), { type: "planned", sets: SETS }];
const SET_OVER: Event[] = [...PLANNED, { type: "timer", name: "set" }];
const GIVE_UP: Event = { type: "timer", name: "give_up" };

describe("starting", () => {
  test("opening the page asks what she is doing and listens", () => {
    const { state, effects } = play([{ type: "open" }]);
    expect(said(effects)).toEqual(["ask_start"]);
    expect(effects.at(-1)).toEqual({ do: "listen", question: "start" });
    expect(state.screen).toBe("home");
  });

  test.each([
    ["five_minutes", "cooking"],
    ["free", "free"],
    ["eaten", "steps"],
  ] as const)("saying %s starts the %s session", (meaning, kind) => {
    expect(play([{ type: "open" }, heard("start", meaning)]).state.kind).toBe(kind);
  });

  test("an unclear answer at the start leaves the buttons there and does not nag", () => {
    const { state, effects } = play([{ type: "open" }, heard("start", "unclear")]);
    expect(state.screen).toBe("home");
    expect(has(effects, "say")).toBe(false);
  });

  test("a whistle on the home screen starts the cooking session", () => {
    expect(play([{ type: "open" }, { type: "whistle" }]).state.kind).toBe("cooking");
  });

  test.each([
    ["cooking", 4.9],
    ["steps", 9.9],
  ] as const)("the daily limit stops a %s session that would not fit", (kind, left) => {
    const { state, effects } = play([{ type: "choose", kind }], left);
    expect(state.end).toBe("limit");
    expect(said(effects)).toEqual(["end_limit"]);
  });
});

describe("family messages", () => {
  test.each([
    ["cooking", "ask_hurts"],
    ["free", "ask_hurts"],
    ["steps", "ask_steps_when"],
  ] as const)("the greeting comes before the first question of a %s session", (kind, question) => {
    const { effects } = play([{ type: "choose", kind }]);
    expect(said(effects)).toEqual(["family_hello", question]);
  });

  test("a session started by the whistle or by voice is greeted too", () => {
    expect(said(play([{ type: "whistle" }]).effects)).toEqual(["family_hello", "ask_hurts"]);
    expect(said(play([{ type: "open" }, heard("start", "eaten")]).effects)).toEqual(["family_hello", "ask_steps_when"]);
  });

  test("no greeting when the daily limit ends the session at once", () => {
    for (const event of [{ type: "choose", kind: "cooking" }, { type: "whistle" }] as Event[]) {
      expect(said(play([event], 0).effects)).toEqual(["end_limit"]);
    }
  });

  test("the greeting is said only once in a session", () => {
    const later = play([{ type: "choose", kind: "steps" }, heard("steps_when", "later")]);
    expect(said(play([{ type: "timer", name: "wait" }], 15, later.state).effects)).not.toContain("family_hello");
    const paused = play([...COOKING, { type: "whistle" }, heard("ready", "ready")]);
    expect(said(paused.effects)).toEqual(["ask_hurts"]);
  });

  test("well done follows the coach's closing line after a finished session", () => {
    const { effects } = play([...SET_OVER, heard("set_end", "done"), { type: "timer", name: "set" }]);
    expect(said(effects)).toEqual(["end_finished", "family_well_done"]);
  });

  test("well done also follows a session ended by tiredness, but not the first rest", () => {
    const rest = play([...SET_OVER, heard("set_end", "tired")]);
    expect(said(rest.effects)).toEqual(["rest"]);
    const again = play([heard("set_end", "tired")], 15, { ...rest.state, screen: "asking", question: "set_end" });
    expect(said(again.effects)).toEqual(["end_tired", "family_well_done"]);
  });

  test.each([
    ["pain", [...SET_OVER, heard("set_end", "pain")]],
    ["dizzy", [...SET_OVER, heard("set_end", "dizzy")]],
    ["stopped", [...PLANNED, { type: "stop" }]],
    ["stopped", [...SET_OVER, heard("set_end", "stop")]],
    ["unclear", [...SET_OVER, heard("set_end", "unclear"), heard("set_end", "unclear"), GIVE_UP]],
    ["limit", [{ type: "choose", kind: "cooking" }]],
  ] as [string, Event[]][])("there is never a well done after %s", (end, events) => {
    const { state, effects } = play(events, end === "limit" ? 0 : 15);
    expect(state.end).toBe(end);
    expect(said(effects)).toEqual([`end_${end}`]);
  });
});

describe("before moving", () => {
  test("every session asks about pain before any move", () => {
    expect(said(play(COOKING).effects)).toEqual(["family_hello", "ask_hurts"]);
    expect(said(play([{ type: "choose", kind: "free" }]).effects)).toEqual(["family_hello", "ask_hurts"]);
    const steps = play([{ type: "choose", kind: "steps" }, heard("steps_when", "now")]);
    expect(said(steps.effects)).toEqual(["ask_hurts"]);
  });

  test("a sore knee is passed on, with her words, when the moves are picked", () => {
    const { effects } = play([...COOKING, heard("hurts", "sore_knee", "முட்டி வலிக்குது")]);
    expect(effects).toContainEqual({
      do: "plan",
      kind: "cooking",
      soreness: "sore_knee",
      said: "முட்டி வலிக்குது",
    });
  });

  test.each(["pain", "dizzy"] as const)("%s means no session at all", (meaning) => {
    const { state, effects } = play([...COOKING, heard("hurts", meaning)]);
    expect(state.end).toBe(meaning);
    expect(has(effects, "plan")).toBe(false);
  });

  test("steps can wait fifteen minutes and then begin", () => {
    const waiting = play([{ type: "choose", kind: "steps" }, heard("steps_when", "later")]);
    expect(waiting.state.screen).toBe("waiting");
    expect(waiting.effects).toContainEqual({ do: "timer", name: "wait", seconds: 900 });
    const begun = play([{ type: "timer", name: "wait" }], 15, waiting.state);
    expect(said(begun.effects)).toEqual(["steps_time", "ask_hurts"]);
  });

  test("she can start the steps while waiting", () => {
    const waiting = play([{ type: "choose", kind: "steps" }, heard("steps_when", "later")]);
    expect(play([heard("steps_when", "now")], 15, waiting.state).state.question).toBe("hurts");
  });
});

describe("moving", () => {
  test("a set explains the move, then counts it", () => {
    const { state, effects } = play(PLANNED);
    expect(state.screen).toBe("moving");
    expect(said(effects)).toEqual(["move_heel_drops"]);
    expect(effects.at(-1)).toEqual({ do: "move", move: "heel_drops", seconds: 30 });
  });

  test("after a set it asks, and 'done' brings the next move", () => {
    const asked = play(SET_OVER);
    expect(said(asked.effects)).toEqual(["ask_set_end"]);
    const { effects } = play([heard("set_end", "done")], 15, asked.state);
    expect(said(effects)).toEqual(["move_wall_push_ups"]);
  });

  test("after the last set it says well done without another question", () => {
    const { state, effects } = play([...SET_OVER, heard("set_end", "done"), { type: "timer", name: "set" }]);
    expect(state.end).toBe("finished");
    expect(said(effects)).toEqual(["end_finished", "family_well_done"]);
    expect(state.setsDone).toBe(2);
  });

  test("the first 'tired' gives a rest and a shorter set, the second ends it", () => {
    const resting = play([...SET_OVER, heard("set_end", "tired")]);
    expect(resting.state.screen).toBe("resting");
    const shorter = play([{ type: "timer", name: "rest" }], 15, resting.state);
    expect(shorter.effects.at(-1)).toEqual({ do: "move", move: "wall_push_ups", seconds: 20 });
    const again = play([heard("set_end", "tired")], 15, {
      ...resting.state,
      screen: "asking",
      question: "set_end",
    });
    expect(again.state.end).toBe("tired");
  });

  test.each(["pain", "dizzy", "stop"] as const)("%s after a set ends the session", (meaning) => {
    const { state } = play([...SET_OVER, heard("set_end", meaning)]);
    expect(state.screen).toBe("ended");
  });

  test("an unclear answer is asked once more", () => {
    const again = play([...SET_OVER, heard("set_end", "unclear")]);
    expect(said(again.effects)).toEqual(["ask_again", "ask_set_end"]);
  });

  test("each new question gets its own second chance", () => {
    const { state } = play([...COOKING, heard("hurts", "unclear"), heard("hurts", "fine")]);
    const set = play([{ type: "planned", sets: SETS }, { type: "timer", name: "set" }], 15, state);
    expect(play([heard("set_end", "unclear")], 15, set.state).state.screen).toBe("asking");
  });

  test("stop works on every screen", () => {
    for (const events of [COOKING, PLANNED, SET_OVER, [...PLANNED, { type: "whistle" } as Event]]) {
      expect(play([...events, { type: "stop" }]).state.end).toBe("stopped");
    }
  });

  test("a plan with no moves ends the session instead of failing", () => {
    expect(play([...COOKING, heard("hurts", "fine"), { type: "planned", sets: [] }]).state.end).toBe("stopped");
  });
});

describe("the whistle", () => {
  test("pauses in the middle of a set and sends her to the stove", () => {
    const { state, effects } = play([...PLANNED, { type: "whistle" }]);
    expect(state.screen).toBe("paused");
    expect(said(effects)).toEqual(["check_stove"]);
  });

  test("then asks if she is ready, and repeats the set she left", () => {
    const paused = play([...PLANNED, { type: "whistle" }, { type: "timer", name: "stove" }]);
    expect(said(paused.effects)).toEqual(["ask_ready"]);
    expect(said(play([heard("ready", "ready")], 15, paused.state).effects)).toEqual(["move_heel_drops"]);
  });

  test("a whistle during the question after a set asks it again before any move, and does not repeat the set", () => {
    const asked = play([...SET_OVER, { type: "whistle" }, heard("ready", "ready")]);
    expect(said(asked.effects)).toEqual(["ask_set_end"]);
    expect(has(asked.effects, "move")).toBe(false);
    expect(said(play([heard("set_end", "done")], 15, asked.state).effects)).toEqual(["move_wall_push_ups"]);
  });

  test("a whistle before the moves are picked goes back to the pain question", () => {
    const { effects } = play([...COOKING, { type: "whistle" }, heard("ready", "ready")]);
    expect(said(effects)).toEqual(["ask_hurts"]);
  });

  test("no clear answer keeps it paused, and it gives up after five minutes", () => {
    const quiet = play([
      ...PLANNED,
      { type: "whistle" },
      { type: "timer", name: "stove" },
      heard("ready", "unclear"),
      heard("ready", "unclear"),
    ]);
    expect(quiet.state.screen).toBe("paused");
    expect(quiet.effects).toEqual([{ do: "timer", name: "give_up", seconds: 300 }]);
    expect(play([{ type: "timer", name: "give_up" }], 15, quiet.state).state.end).toBe("stopped");
  });

  test("another whistle while paused starts the stove check again", () => {
    const { state, effects } = play([...PLANNED, { type: "whistle" }, { type: "whistle" }]);
    expect(state.screen).toBe("paused");
    expect(said(effects)).toEqual(["check_stove"]);
  });

  test("is ignored when nothing is running", () => {
    const over = play([...PLANNED, { type: "stop" }]).state;
    expect(next(over, { type: "whistle" }, 15)).toEqual({ state: over });
  });
});

test("late or unexpected events change nothing", () => {
  const moving = play(PLANNED).state;
  for (const event of [
    heard("hurts", "fine"),
    { type: "timer", name: "rest" },
    { type: "planned", sets: SETS },
    { type: "open" },
    { type: "choose", kind: "steps" },
  ] as Event[]) {
    expect(next(moving, event, 15)).toEqual({ state: moving });
  }
});

const WHISTLED: Event[] = [{ type: "whistle" }, { type: "timer", name: "stove" }, heard("ready", "ready")];

describe("a question cut off by the whistle", () => {
  const STEPS: Event[] = [{ type: "choose", kind: "steps" }];
  const AFTER_WAIT: Event[] = [...STEPS, heard("steps_when", "later"), { type: "timer", name: "wait" }];
  const CASES: [string, Event[], string][] = [
    ["about pain before the session", COOKING, "ask_hurts"],
    ["about when to walk", STEPS, "ask_steps_when"],
    ["about pain after the wait", AFTER_WAIT, "ask_hurts"],
    ["after a set", SET_OVER, "ask_set_end"],
    ["asked a second time", [...SET_OVER, heard("set_end", "unclear")], "ask_set_end"],
  ];

  test.each(CASES)("%s is asked again before any move", (_, events, line) => {
    const { state, effects } = play([...events, ...WHISTLED]);
    expect(state.screen).toBe("asking");
    expect(said(effects)).toEqual([line]);
    expect(has(effects, "move")).toBe(false);
    expect(has(effects, "plan")).toBe(false);
    expect(effects.at(-1)).toMatchObject({ do: "listen" });
  });

  test.each(CASES)("%s survives two whistles in a row, and one more when asked again", (_, events, line) => {
    const twice = [...events, { type: "whistle" } as Event, ...WHISTLED];
    expect(said(play(twice).effects)).toEqual([line]);
    expect(said(play([...twice, ...WHISTLED]).effects)).toEqual([line]);
  });

  test("it survives a whistle while she is asked if she is ready", () => {
    const events: Event[] = [...SET_OVER, { type: "whistle" }, { type: "timer", name: "stove" }, ...WHISTLED];
    expect(said(play(events).effects)).toEqual(["ask_set_end"]);
  });

  test("an early tap on Ready brings the question back too", () => {
    const { effects } = play([...SET_OVER, { type: "whistle" }, heard("ready", "ready")]);
    expect(said(effects)).toEqual(["ask_set_end"]);
  });

  test("the answer that was cut off does not count afterwards", () => {
    const asked = play([...SET_OVER, ...WHISTLED]).state;
    const hurt = play([heard("set_end", "pain")], 15, asked);
    expect(hurt.state.end).toBe("pain");
    expect(has(hurt.effects, "move")).toBe(false);
  });

  test("a whistle during a rest goes on with the shorter set, as nothing was left unanswered", () => {
    const { effects } = play([...SET_OVER, heard("set_end", "tired"), ...WHISTLED]);
    expect(effects.at(-1)).toEqual({ do: "move", move: "wall_push_ups", seconds: 20 });
  });
});

describe("after the fifteen minute wait", () => {
  const CALLED: Event[] = [
    { type: "choose", kind: "steps" },
    heard("steps_when", "later"),
    { type: "timer", name: "wait" },
    heard("hurts", "unclear"),
    heard("hurts", "unclear"),
  ];

  test("a second unclear answer keeps the question for the give-up time", () => {
    const { state, effects } = play(CALLED);
    expect(state.screen).toBe("asking");
    expect(state.question).toBe("hurts");
    expect(effects).toEqual([{ do: "timer", name: "give_up", seconds: 300 }]);
    expect(play([{ type: "timer", name: "give_up" }], 15, state).state.end).toBe("unclear");
  });

  test("she can still answer with a button", () => {
    expect(play([heard("hurts", "fine")], 15, play(CALLED).state).state.screen).toBe("planning");
  });

});

describe("a question nobody answers clearly", () => {
  const twice = (question: NonNullable<State["question"]>): Event[] => [heard(question, "unclear"), heard(question, "unclear")];
  const CASES: [string, NonNullable<State["question"]>, Event[]][] = [
    ["about pain before cooking", "hurts", COOKING],
    ["about pain before free time", "hurts", [{ type: "choose", kind: "free" }]],
    ["about pain before a walk", "hurts", [{ type: "choose", kind: "steps" }, heard("steps_when", "now")]],
    ["about when to walk", "steps_when", [{ type: "choose", kind: "steps" }]],
    ["after a set", "set_end", SET_OVER],
  ];

  test.each(CASES)("%s stays on screen for five minutes, and nothing is said or started", (_, question, events) => {
    const { state, effects } = play([...events, ...twice(question)]);
    expect(state).toMatchObject({ screen: "asking", question });
    expect(state.end).toBeUndefined();
    expect(effects).toEqual([{ do: "timer", name: "give_up", seconds: 300 }]);
  });

  test.each(CASES)("%s ends the session once the five minutes are over", (_, question, events) => {
    const { state, effects } = play([...events, ...twice(question), GIVE_UP]);
    expect(state.end).toBe("unclear");
    expect(said(effects)).toEqual(["end_unclear"]);
    expect(has(effects, "move")).toBe(false);
  });

  test("a button still answers it, and only then does a move start", () => {
    const held = play([...SET_OVER, ...twice("set_end")]).state;
    expect(said(play([heard("set_end", "done")], 15, held).effects)).toEqual(["move_wall_push_ups"]);
    const before = play([...COOKING, ...twice("hurts")]).state;
    expect(play([heard("hurts", "fine")], 15, before).state.screen).toBe("planning");
  });

  test.each(["pain", "dizzy"] as const)("a %s answer given late ends the session", (meaning) => {
    for (const [question, events] of [["hurts", COOKING], ["set_end", SET_OVER]] as const) {
      const { state, effects } = play([...events, ...twice(question), heard(question, meaning)]);
      expect(state.end).toBe(meaning);
      expect(has(effects, "move")).toBe(false);
      expect(has(effects, "plan")).toBe(false);
    }
  });

  test("a whistle while it is held asks it again afterwards", () => {
    const { effects } = play([...SET_OVER, ...twice("set_end"), ...WHISTLED]);
    expect(said(effects)).toEqual(["ask_set_end"]);
    expect(has(effects, "move")).toBe(false);
  });

  test("an old five minute timer does not end a question asked afresh", () => {
    const asked = play([...SET_OVER, ...twice("set_end"), ...WHISTLED]).state;
    expect(next(asked, GIVE_UP, 15)).toEqual({ state: asked });
  });
});

describe("a sore spot", () => {
  test.each([
    ["cooking", "sore_knee"],
    ["cooking", "sore_shoulder"],
    ["free", "sore_knee"],
    ["free", "sore_shoulder"],
    ["steps", "sore_knee"],
  ] as const)("in a %s session, %s is remembered because moves are left out", (kind, sore) => {
    const start: Event[] = [{ type: "choose", kind }];
    if (kind === "steps") start.push(heard("steps_when", "now"));
    expect(play([...start, heard("hurts", sore)]).state.leftOut).toBe(sore);
  });

  test("nothing is noted when no move is left out", () => {
    const walk: Event[] = [{ type: "choose", kind: "steps" }, heard("steps_when", "now")];
    expect(play([...walk, heard("hurts", "sore_shoulder")]).state.leftOut).toBeUndefined();
    expect(play([...COOKING, heard("hurts", "fine")]).state.leftOut).toBeUndefined();
  });

  test("it is remembered through every set, a rest and a whistle, until a new session", () => {
    const events: Event[] = [...COOKING, heard("hurts", "sore_knee"), { type: "planned", sets: SETS }];
    const second = play([
      ...events,
      ...WHISTLED,
      { type: "timer", name: "set" },
      heard("set_end", "tired"),
      { type: "timer", name: "rest" },
    ]).state;
    expect(second).toMatchObject({ screen: "moving", leftOut: "sore_knee" });
    const after = play([{ type: "stop" }, { type: "choose", kind: "cooking" }], 15, second).state;
    expect(after.leftOut).toBeUndefined();
  });
});

describe("the page out of sight", () => {
  const HIDDEN: Event = { type: "hidden" };
  const SHOWN: Event = { type: "shown" };

  test("Stop holds, even when the page is still coming back", () => {
    const { state, effects } = play([...PLANNED, { type: "hidden" }, { type: "stop" }, { type: "shown" }]);
    expect(state.screen).toBe("ended");
    expect(state.end).toBe("stopped");
    expect(effects).toEqual([]);
  });

  test("a set cut short does not count, and she is asked if she is ready on return", () => {
    const away = play([...PLANNED, HIDDEN]);
    expect(away.state.screen).toBe("paused");
    expect(away.effects).toEqual([]);
    expect(away.state.setsDone).toBe(0);
    // The set's own timer is now too late to count.
    expect(next(away.state, { type: "timer", name: "set" }, 15).state).toBe(away.state);

    const back = play([SHOWN], 15, away.state);
    expect(said(back.effects)).toEqual(["ask_ready"]);
    expect(said(play([heard("ready", "ready")], 15, back.state).effects)).toEqual(["move_heel_drops"]);
  });

  test("the last set is not finished by time spent away", () => {
    const events = [...SET_OVER, heard("set_end", "done"), HIDDEN, { type: "timer", name: "set" } as Event];
    expect(play(events).state.end).toBeUndefined();
  });

  test.each([
    ["a rest running out", [...SET_OVER, heard("set_end", "tired"), HIDDEN, { type: "timer", name: "rest" }]],
    ["a plan arriving", [...COOKING, heard("hurts", "fine"), HIDDEN, { type: "planned", sets: SETS }]],
    ["an answer heard", [...SET_OVER, HIDDEN, heard("set_end", "done")]],
  ] as [string, Event[]][])("no set starts after %s while away", (_, events) => {
    const away = play(events);
    expect(away.state.screen).toBe("paused");
    expect(has(away.effects, "move")).toBe(false);
    expect(said(play([SHOWN], 15, away.state).effects)).toEqual(["ask_ready"]);
  });

  test("on other screens nothing is said or cut off", () => {
    const asking = play(COOKING).state;
    const away = next(asking, HIDDEN, 15);
    expect(away.effects).toBeUndefined();
    expect(away.state).toMatchObject({ screen: "asking", question: "hurts" });
    expect(next(away.state, SHOWN, 15).effects).toBeUndefined();
  });

  test("coming back without having left changes nothing", () => {
    const moving = play(PLANNED).state;
    expect(next(moving, SHOWN, 15)).toEqual({ state: moving });
  });
});
