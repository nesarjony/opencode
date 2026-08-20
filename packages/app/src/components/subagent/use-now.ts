import { createEffect, createSignal, onCleanup } from "solid-js"

/**
 * A clock that only ticks while something is still running.
 *
 * Elapsed time is the one field on a subagent row that changes without an
 * event to drive it, so it needs a timer - but a settled roster is a static
 * list, and re-rendering it once a second to recompute durations that can no
 * longer change is pure waste. In a four-pane window that is four wasted
 * renders a second for as long as the window stays open.
 *
 * `live` is read reactively, so the interval is created when the first dispatch
 * starts and torn down when the last one finishes.
 */
export function createNowClock(live: () => boolean) {
  const [now, setNow] = createSignal(Date.now())
  createEffect(() => {
    if (!live()) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    onCleanup(() => clearInterval(timer))
  })
  return now
}
