// Remembers today's minutes, the last moves and whether to listen for the cooker, only on this phone.

import safeList from "../../shared/moves.json";
import type { End, Kind } from "./engine";

const KEY = "coach-diary";
// Kept apart, so that using the switch does not start the first week.
const COOKER_KEY = "coach-cooker";
const FIRST_WEEK_MINUTES = 15;
const DAILY_MINUTES = 25;
const WEEK = 7;

interface Page {
  firstDay: string;
  day: string;
  minutes: number;
  moves: string[];
  /** The latest days she moved. Left out in a diary from before this was kept. */
  days?: string[];
}

export class Diary {
  private memory: Page | null = null;
  private cooker: boolean | null = null;

  constructor(
    private store: Pick<Storage, "getItem" | "setItem">,
    private now: () => Date = () => new Date(),
  ) {}

  minutesLeft(): number {
    const page = this.read();
    const daysSinceStart = Math.round((Date.parse(this.today()) - Date.parse(page.firstDay)) / 86_400_000);
    const limit = daysSinceStart < 7 ? FIRST_WEEK_MINUTES : DAILY_MINUTES;
    return Math.max(0, limit - page.minutes);
  }

  /** Whether to listen for the cooker's whistle. Off until she switches it on. */
  get cookerOn(): boolean {
    if (this.cooker === null) {
      try {
        this.cooker = this.store.getItem(COOKER_KEY) === "on";
      } catch {
        this.cooker = false;
      }
    }
    return this.cooker;
  }

  set cookerOn(on: boolean) {
    this.cooker = on;
    try {
      this.store.setItem(COOKER_KEY, on ? "on" : "off");
    } catch {
      // Blocked storage: the choice still holds until the page is closed.
    }
  }

  /** Today's whole minutes for the ending screen, or 0 when none should be shown. */
  minutesToShow(end?: End): number {
    // Not after pain, dizziness or anything else that cut the session off.
    if (end !== "finished" && end !== "tired" && end !== "stopped") return 0;
    // Rounded down. The small addition makes up for sums such as six sixths.
    return Math.floor(this.read().minutes + 1e-6);
  }

  /** The last seven days, today last, and whether she moved on each. */
  week(): { weekday: number; moved: boolean }[] {
    const days = this.read().days ?? [];
    const today = this.now();
    return Array.from({ length: WEEK }, (_, i) => {
      const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (WEEK - 1 - i));
      return { weekday: date.getDay(), moved: days.includes(dayOf(date)) };
    });
  }

  lastMoves(): string[] {
    return this.read().moves;
  }

  record(kind: Kind, setsDone: number, setsPlanned: number, moves: string[]): void {
    if (!setsDone || !setsPlanned) return;
    const page = this.read();
    page.minutes += (safeList.sessions[kind].minutes * setsDone) / setsPlanned;
    page.days = [...new Set([...(page.days ?? []), page.day])].slice(-WEEK);
    if (moves.length) page.moves = moves;
    this.memory = page;
    try {
      this.store.setItem(KEY, JSON.stringify(page));
    } catch {
      // Private browsing can block storage. The page in memory still counts.
    }
  }

  private read(): Page {
    const today = this.today();
    const page = this.saved() ?? { firstDay: today, day: today, minutes: 0, moves: [] };
    return page.day === today ? { ...page } : { ...page, day: today, minutes: 0 };
  }

  private saved(): Page | null {
    if (this.memory) return this.memory;
    try {
      const page = JSON.parse(this.store.getItem(KEY) ?? "null");
      const usable =
        page && !Number.isNaN(Date.parse(page.firstDay)) && Number.isFinite(page.minutes) && Array.isArray(page.moves);
      if (usable && !Array.isArray(page.days)) delete page.days;
      return usable ? page : null;
    } catch {
      return null;
    }
  }

  private today(): string {
    return dayOf(this.now());
  }
}

function dayOf(date: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}
