import { createContext, useContext, type Accessor } from "solid-js"

/** Identifies the focused live session in a desktop Board overview. */
export const BoardPaneActiveContext = createContext<Accessor<boolean>>(() => true)

export function useBoardPaneActive() {
  return useContext(BoardPaneActiveContext)
}
