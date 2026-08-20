import { createSignal, onCleanup, Show, type JSX } from "solid-js"
import { createResizeObserver } from "@solid-primitives/resize-observer"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { Icon as IconV2 } from "@opencode-ai/ui/v2/icon"
import { useLanguage } from "@/context/language"

/** Past this a pointer is panning the row, not pressing what is under it. */
const DRAG_SLOP = 8

/**
 * A one-line row you can swipe.
 *
 * The hard part is not the scrolling, it is making sure a swipe never counts as
 * a press. A row of send-on-tap buttons that fires whatever the finger happens
 * to lift over is worse than no row at all, so a drag past a few pixels
 * swallows the click that follows it - and every child is told, through
 * `dragging`, to abandon any press it had started.
 *
 * Desktop gets the same row: a hidden scrollbar cannot be moved with a wheel,
 * so vertical wheel is mapped to horizontal scroll and the row can be grabbed
 * and pulled like the touch version.
 */
export function QuickScroller(props: { children: JSX.Element; label?: string; dragging?: (value: boolean) => void }) {
  const language = useLanguage()
  const [start, setStart] = createSignal(false)
  const [end, setEnd] = createSignal(false)
  let element: HTMLDivElement | undefined

  const drag = { active: false, moved: false, x: 0, left: 0, id: -1 }
  let swallowClick = false

  const measure = () => {
    if (!element) return
    setStart(element.scrollLeft > 2)
    setEnd(element.scrollLeft < element.scrollWidth - element.clientWidth - 2)
  }

  const endDrag = () => {
    if (!drag.active) return
    drag.active = false
    if (element) element.style.scrollBehavior = ""
    if (drag.id !== -1) {
      try {
        element?.releasePointerCapture(drag.id)
      } catch {
        // Older engines drop capture on their own; nothing to release.
      }
      drag.id = -1
    }
    if (drag.moved) swallowClick = true
    props.dragging?.(false)
  }

  const setup = (node: HTMLDivElement) => {
    element = node
    // A quick shelf is opened for the next immediate action. Reopening it at
    // the previous horizontal offset can hide the first, most-used chip.
    node.scrollLeft = 0
    measure()
    requestAnimationFrame(() => {
      if (element !== node) return
      node.scrollLeft = 0
      measure()
    })
    createResizeObserver(node, measure)

    // A row with a hidden scrollbar cannot be moved by a wheel, so it reads as
    // stuck on desktop. Only claim the gesture when it is vertical and there is
    // somewhere to go, so trackpad side-swipes keep working natively.
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
      if (node.scrollWidth <= node.clientWidth) return
      event.preventDefault()
      node.scrollLeft += event.deltaY
      measure()
    }

    // Touch already has momentum scrolling; hijacking it would replace a good
    // native gesture with a worse hand-written one.
    const onPointerDown = (event: PointerEvent) => {
      swallowClick = false
      if (event.pointerType === "touch") return
      if (node.scrollWidth <= node.clientWidth) return
      drag.active = true
      drag.moved = false
      drag.x = event.clientX
      drag.left = node.scrollLeft
      drag.id = event.pointerId
      node.style.scrollBehavior = "auto"
      try {
        node.setPointerCapture(event.pointerId)
      } catch {
        drag.id = -1
      }
    }

    const onPointerMove = (event: PointerEvent) => {
      if (!drag.active) return
      const delta = event.clientX - drag.x
      if (!drag.moved && Math.abs(delta) > DRAG_SLOP) {
        drag.moved = true
        // Tells the chips to drop the press they were tracking, so a pan can
        // never resolve into a send.
        props.dragging?.(true)
      }
      node.scrollLeft = drag.left - delta
      measure()
    }

    const onClickCapture = (event: MouseEvent) => {
      if (!swallowClick) return
      swallowClick = false
      event.stopPropagation()
      event.preventDefault()
    }

    node.addEventListener("wheel", onWheel, { passive: false })
    node.addEventListener("pointerdown", onPointerDown)
    node.addEventListener("pointermove", onPointerMove)
    node.addEventListener("pointerup", endDrag)
    node.addEventListener("pointercancel", endDrag)
    node.addEventListener("pointerleave", endDrag)
    node.addEventListener("click", onClickCapture, true)

    onCleanup(() => {
      node.removeEventListener("wheel", onWheel)
      node.removeEventListener("pointerdown", onPointerDown)
      node.removeEventListener("pointermove", onPointerMove)
      node.removeEventListener("pointerup", endDrag)
      node.removeEventListener("pointercancel", endDrag)
      node.removeEventListener("pointerleave", endDrag)
      node.removeEventListener("click", onClickCapture, true)
    })
  }

  const page = (direction: 1 | -1) => {
    if (!element) return
    element.scrollBy({ left: direction * Math.max(160, element.clientWidth * 0.8), behavior: "smooth" })
  }

  return (
    <div data-slot="quick-scroller" data-start={start() ? "" : undefined} data-end={end() ? "" : undefined}>
      {/*
        Arrows are for pointers that cannot swipe. On touch they would just be
        two more things covering the chips.
      */}
      <Show when={start()}>
        <div data-slot="quick-scroller-arrow" data-side="start">
          <IconButtonV2
            type="button"
            size="small"
            variant="ghost-muted"
            icon={<IconV2 name="chevron-down" />}
            aria-label={language.t("quick.scrollStart")}
            onClick={() => page(-1)}
          />
        </div>
      </Show>

      <div ref={setup} data-slot="quick-scroll" role="group" aria-label={props.label} onScroll={measure}>
        {props.children}
      </div>

      <Show when={end()}>
        <div data-slot="quick-scroller-arrow" data-side="end">
          <IconButtonV2
            type="button"
            size="small"
            variant="ghost-muted"
            icon={<IconV2 name="chevron-down" />}
            aria-label={language.t("quick.scrollEnd")}
            onClick={() => page(1)}
          />
        </div>
      </Show>
    </div>
  )
}
