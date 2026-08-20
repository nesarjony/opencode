import { createContext, createMemo, Show, useContext, type ParentProps, type Accessor, type Context } from "solid-js"

// Solid contexts are identity objects. During Vite HMR an importer can retain a
// provider created by the previous module while a dependent module starts using
// a freshly-created consumer. Keeping the identity stable prevents a false
// "must be used within a context provider" error until the next full reload.
// The registry holds only context definitions, never provider values, so it is
// safe to share for the lifetime of a browser (and an SSR process).
const contextRegistryKey = "__opencodeSimpleContextRegistry__" as const
type ContextRegistryHost = typeof globalThis & {
  [contextRegistryKey]?: Map<string, unknown>
}

function stableContext<T>(name: string): Context<T | undefined> {
  const host = globalThis as ContextRegistryHost
  const registry = host[contextRegistryKey] ?? (host[contextRegistryKey] = new Map())
  const existing = registry.get(name) as Context<T | undefined> | undefined
  if (existing) return existing

  const context = createContext<T>()
  registry.set(name, context)
  return context
}

export function createSimpleContext<T, Props extends Record<string, any>>(
  input: {
    name: string
    init: ((input: Props) => T) | (() => T)
  } & (T extends { ready: unknown } ? { gate: boolean } : { gate?: boolean }),
) {
  const ctx = stableContext<T>(input.name)

  return {
    provider: (props: ParentProps<Props>) => {
      const init = input.init(props)
      const gate = input.gate ?? true

      if (!gate) {
        return <ctx.Provider value={init}>{props.children}</ctx.Provider>
      }

      // Access init.ready inside the memo to make it reactive for getter properties
      const isReady = createMemo(() => {
        // @ts-expect-error
        const ready = init.ready as Accessor<boolean> | boolean | undefined
        return ready === undefined || (typeof ready === "function" ? ready() : ready)
      })
      return (
        <Show when={isReady()}>
          <ctx.Provider value={init}>{props.children}</ctx.Provider>
        </Show>
      )
    },
    use() {
      const value = useContext(ctx)
      if (!value) throw new Error(`${input.name} context must be used within a context provider`)
      return value
    },
  }
}
