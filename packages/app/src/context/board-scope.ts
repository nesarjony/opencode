import { createContext, useContext, type Accessor } from "solid-js"

/** Present only while rendering a Board-owned session route or desktop pane. */
export const BoardScopeContext = createContext<Accessor<string | undefined>>(() => undefined)

export function useBoardScope() {
  return useContext(BoardScopeContext)
}
