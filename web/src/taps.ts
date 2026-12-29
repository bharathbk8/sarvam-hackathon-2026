// A second tap meant for the screen before must not press whatever is there now.

export const TAP_PAUSE = 500;

export class TapGuard {
  private screen: string | null = null;
  private changedAt = -Infinity;
  private here: string[] = [];
  private before: string[] = [];

  /** `urgent` names the ways this screen offers to stop: Stop, pain and dizzy. */
  show(screen: string, urgent: string[], now: number): void {
    if (screen !== this.screen) {
      // The first screen replaces nothing, so it can be tapped at once.
      if (this.screen !== null) this.changedAt = now;
      this.before = this.here;
      this.screen = screen;
    }
    this.here = urgent;
  }

  /** True when a tap must do nothing. A way to stop that was already there always works. */
  blocks(urgent: string | undefined, now: number): boolean {
    return now - this.changedAt < TAP_PAUSE && !(urgent && this.before.includes(urgent));
  }
}
