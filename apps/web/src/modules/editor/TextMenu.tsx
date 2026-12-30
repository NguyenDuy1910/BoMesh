import { Dropdown } from "@heroui/react";
import { useEffect, useRef, type ReactNode } from "react";

/** A closed menu gives the focus back to its button within this time; past it, the choice runs anyway. */
const CLOSING_MS = 400;

/**
 * A menu whose choices are about the text. A menu keeps the focus until it is gone and then hands it to its button, so
 * a choice runs only then: the text, or the panel the choice opens, takes the focus last and typing goes on there.
 */
export function TextMenu({ label, trigger, placement, onAction, isOpen, onOpenChange, children }: {
  label: string;
  trigger: ReactNode;
  placement: "bottom start" | "bottom end";
  onAction: (key: string) => void;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const chosen = useRef<{ run: () => void; timer: number } | null>(null);
  const run = () => {
    const now = chosen.current;
    if (!now) return;
    chosen.current = null;
    window.clearTimeout(now.timer);
    now.run();
  };
  useEffect(() => () => window.clearTimeout(chosen.current?.timer), []);
  return (
    // A popover's events bubble here through React; only the button's own focus counts.
    <span className="ed-menuhost" onFocus={(e) => e.currentTarget.contains(e.target) && run()}>
      <Dropdown isOpen={isOpen} onOpenChange={onOpenChange}>
        {trigger}
        <Dropdown.Popover placement={placement}>
          <Dropdown.Menu aria-label={label} onAction={(key) => (chosen.current = { run: () => onAction(String(key)), timer: window.setTimeout(run, CLOSING_MS) })}>
            {children}
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
    </span>
  );
}
