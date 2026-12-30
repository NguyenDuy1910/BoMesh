const MAC: Readonly<Record<string, string>> = { Mod: "⌘", Shift: "⇧", Alt: "⌥", Enter: "↵" };
const OTHER: Readonly<Record<string, string>> = { Mod: "Ctrl", Enter: "Enter" };

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** A shortcut as this computer writes it: "Mod+B" → "⌘B" or "Ctrl+B". */
export function fmtKeys(keys: string): string {
  const mac = isMac();
  return keys
    .split("+")
    .map((key) => (mac ? MAC : OTHER)[key] ?? key)
    .join(mac ? "" : "+");
}
