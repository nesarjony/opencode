import { createContext, useContext, type Accessor } from "solid-js"

export const BoardBarContext = createContext<{
  visible: Accessor<boolean>
  setVisible: (visible: boolean) => void
}>({
  visible: () => false,
  setVisible: () => undefined,
})

export function useBoardBar() {
  return useContext(BoardBarContext)
}
