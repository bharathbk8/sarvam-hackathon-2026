// Talks to our server. When it cannot, the session goes on without it.

import safeList from "../../shared/moves.json";
import type { Heard } from "./coach";
import type { Kind, MoveSet, Question, Soreness } from "./engine";
import { linked } from "./signals";

export const LANGUAGE = "ta-IN";
const PATIENCE = 12_000;
const STRENGTH_SETS = 6;

export async function sendAnswer(clip: Blob, question: Question, signal: AbortSignal): Promise<Heard | null> {
  const form = new FormData();
  form.set("clip", clip, "answer.wav");
  form.set("question", question);
  form.set("language", LANGUAGE);
  try {
    const response = await fetch("/api/understand", {
      method: "POST",
      body: form,
      signal: linked([signal], PATIENCE),
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

export async function getPlan(
  session: Kind,
  soreness: Soreness | null,
  said: string,
  recent: string[],
): Promise<MoveSet[]> {
  const allowed = allowedMoves(session, soreness);
  try {
    const response = await fetch("/api/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session, soreness, said, recent: recent.slice(0, 10) }),
      signal: linked([], PATIENCE),
    });
    const { sets } = (await response.json()) as { sets: MoveSet[] };
    if (response.ok && sets.length && sets.every((set) => allowed.includes(set.move))) return sets;
  } catch {
    // Fall through to our own set.
  }
  return ownPlan(session, allowed, recent);
}

function allowedMoves(session: Kind, soreness: Soreness | null): string[] {
  const avoid = soreness ? safeList.avoid[soreness] : [];
  return safeList.sessions[session].moves.filter((move) => !avoid.includes(move));
}

function ownPlan(session: Kind, allowed: string[], recent: string[]): MoveSet[] {
  if (session === "steps") {
    const main = allowed.filter((move) => move !== "slow_steps");
    const blocks = [120, 120, 120, 120, 60].map((seconds, i) => ({ move: main[i % main.length], seconds }));
    return [...blocks, { move: "slow_steps", seconds: 60 }];
  }
  const from = allowed.indexOf(recent[0]) + 1;
  return Array.from({ length: STRENGTH_SETS }, (_, i) => ({ move: allowed[(from + i) % allowed.length], seconds: 30 }));
}
