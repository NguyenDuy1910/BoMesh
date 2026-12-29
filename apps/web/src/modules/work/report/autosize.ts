/**
 * How tall a text area that grows with its text should be. Pure: the element's measures in, a height out.
 * `scroll` and `client` are the element's `scrollHeight` and `clientHeight` (text and padding, without the border),
 * `offset` its `offsetHeight` (the border included): the height set is the border box's (`box-sizing: border-box`).
 */
export interface Measured {
  scroll: number;
  client: number;
  offset: number;
}

/**
 * The height that shows all of the text, or null when the text already fits. `scrollHeight` is never smaller than
 * the box, so a box that fits must not be "grown" again: a text area without a border would otherwise gain height
 * with every key typed, and the whole page would be laid out again each time.
 */
export function grownHeight({ scroll, client, offset }: Measured): number | null {
  return scroll > client ? scroll + (offset - client) : null;
}

/** A text as a text area holds it: every line break is one line feed. */
export function asTyped(text: string): string {
  return text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text;
}
