// Remembers today's minutes and the last moves, only on this phone.

import safeList from "../../shared/moves.json";
import type { Kind } from "./engine";

const KEY = "coach-diary";
const FIRST_WEEK_MINUTES = 15;
const DAILY_MINUTES = 25;

interface Page {
  firstDay: string;
  day: string;
  minutes: number;
  moves: string[];
}

export class Diary {
  private memory: Page | null = null;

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

  lastMoves(): string[] {
    return this.read().moves;
  }

  record(kind: Kind, setsDone: number, setsPlanned: number, moves: string[]): void {
    if (!setsDone || !setsPlanned) return;
    const page = this.read();
    page.minutes += (safeList.sessions[kind].minutes * setsDone) / setsPlanned;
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
      return usable ? page : null;
    } catch {
      return null;
    }
  }

  private today(): string {
    const now = this.now();
    const two = (value: number) => String(value).padStart(2, "0");
    return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  }
}
