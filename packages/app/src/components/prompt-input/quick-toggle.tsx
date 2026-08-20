import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { Icon } from "@opencode-ai/ui/icon"
import { KeybindV2 } from "@opencode-ai/ui/v2/keybind-v2"
import { TooltipV2 } from "@opencode-ai/ui/v2/tooltip-v2"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"

/**
 * Summons the quick bar for the composer it sits in.
 *
 * The bar is worth two rows only while you are picking something out of it, so
 * it is not on screen the rest of the time. This button makes that affordable:
 * it lives in the composer toolbar, which is already there, and costs no height
 * of its own.
 *
 * Open/closed is passed in rather than read from the snippet store on purpose.
 * The store is global - every composer shares one list of chips - and a split
 * window holds four composers, so a shared flag opened all four at once.
 */
export function QuickToggle(props: { open: boolean; onToggle: () => void }) {
  const command = useCommand()
  const language = useLanguage()

  const label = () => language.t(props.open ? "quick.hide" : "quick.show")

  // Registered rather than bound inline so it shows up in the palette and in
  // settings alongside every other composer shortcut, and can be rebound there.
  command.register("quick", () => [
    {
      id: "quick.toggle",
      title: language.t("quick.command.toggle"),
      category: language.t("command.category.session"),
      keybind: "mod+j",
      onSelect: () => props.onToggle(),
    },
  ])

  return (
    <TooltipV2
      placement="top"
      value={
        <>
          {label()}
          <KeybindV2 keys={command.keybindParts("quick.toggle")} variant="neutral" />
        </>
      }
    >
      <IconButtonV2
        type="button"
        variant="ghost-muted"
        size="large"
        data-action="quick-toggle"
        icon={<Icon name="prompt" />}
        state={props.open ? "pressed" : undefined}
        aria-label={label()}
        aria-expanded={props.open}
        onClick={() => props.onToggle()}
      />
    </TooltipV2>
  )
}
