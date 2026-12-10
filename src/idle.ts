// The idle marks: a look at the draft after a long silence (see sensors.ts).

/** A mark this far past its time was slept through. */
const SLEPT_THROUGH_MS = 60_000;

/**
 * Calls `onIdle` at each mark of silence, counted from the last arm() (an edit, a cursor move). A
 * mark that comes long past its time was slept through: the computer slept, and the timer only
 * fired as it woke. The writer was away, not idle at the keyboard, and the look would come as they
 * open the lid, before the network is back: the count starts again instead.
 */
export class IdleMarks {
    private timers: NodeJS.Timeout[] = [];

    constructor(private readonly marksMs: readonly number[], private readonly onIdle: () => void) {}

    arm(): void {
        this.stop();
        const armedAt = Date.now();
        this.timers = this.marksMs.map((ms) => setTimeout(() => {
            if (Date.now() - armedAt - ms > SLEPT_THROUGH_MS) {
                this.arm();
                return;
            }
            this.onIdle();
        }, ms));
    }

    stop(): void {
        this.timers.forEach(clearTimeout);
        this.timers = [];
    }
}
