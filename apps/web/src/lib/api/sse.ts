/**
 * Server-Sent Events framing (WHATWG event-stream format) for the API's streams: `:converse` (chat) and
 * `operations/{op}:watch`. Both send `id:`, `event:` and `data:` frames and a `: ping` comment every 15 s.
 *
 * Bytes arrive in arbitrary chunks: a frame, a line, even a multi-byte UTF-8
 * character can be split across reads. The decoder keeps the unfinished tail
 * and emits only complete frames: `event:` names the event type,
 * `id:` the event's sequence number, `data:` lines (possibly several) join
 * with "\n" into the JSON payload. Comment lines (`:`, the heartbeat) and
 * unknown fields are ignored. Each push scans only the chunk it was given and
 * keeps an unfinished line as the chunks that make it up, so a large frame
 * arriving in many chunks costs its own length, not its length times the chunks.
 */

export interface SseFrame {
  /** `event:` field; "message" when the frame named none. */
  event: string;
  data: string;
  /** `id:` field, when the frame named one. */
  id?: string;
}

export class SseDecoder {
  private readonly decoder = new TextDecoder();
  /** The unfinished line, as the chunks that make it up (joined only when it ends: a long line arriving in many
   *  chunks is never copied once per chunk). */
  private parts: string[] = [];
  /** The last chunk ended with a lone "\r": a "\n" starting the next one belongs to it. */
  private afterCr = false;
  private event = "";
  private id: string | undefined;
  private data: string[] = [];

  /** Feed one chunk; returns the frames it completed. */
  push(chunk: Uint8Array | string): SseFrame[] {
    return this.scan(typeof chunk === "string" ? chunk : this.decoder.decode(chunk, { stream: true }), false);
  }

  /** End of stream: flushes a final frame that had no trailing blank line. */
  end(): SseFrame[] {
    return this.scan(this.decoder.decode(), true);
  }

  private scan(chunk: string, final: boolean): SseFrame[] {
    const frames: SseFrame[] = [];
    let at = 0;
    if (this.afterCr) {
      this.afterCr = false;
      if (chunk.startsWith("\n")) at = 1;
    }
    for (;;) {
      // The next line break at or after `at`, in this chunk only.
      let lf = chunk.indexOf("\n", at);
      let cr = chunk.indexOf("\r", at);
      if (lf < 0 && cr < 0) break;
      if (lf < 0) lf = Infinity;
      if (cr < 0) cr = Infinity;
      const end = Math.min(lf, cr);
      this.parts.push(chunk.slice(at, end));
      const frame = this.line(this.parts.length === 1 ? this.parts[0]! : this.parts.join(""));
      this.parts = [];
      if (frame) frames.push(frame);
      if (end === cr) {
        if (chunk[end + 1] === "\n") at = end + 2;
        else {
          at = end + 1;
          // A lone "\r" at the very end may be the first half of "\r\n" split across chunks.
          if (at === chunk.length) this.afterCr = true;
        }
      } else at = end + 1;
    }
    if (at < chunk.length) this.parts.push(chunk.slice(at));
    if (final) {
      if (this.parts.length) {
        const frame = this.line(this.parts.join(""));
        this.parts = [];
        if (frame) frames.push(frame);
      }
      const frame = this.dispatch();
      if (frame) frames.push(frame);
    }
    return frames;
  }

  private line(line: string): SseFrame | null {
    if (line === "") return this.dispatch();
    if (line.startsWith(":")) return null;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") this.event = value;
    else if (field === "data") this.data.push(value);
    else if (field === "id" && !value.includes("\0")) this.id = value;
    return null;
  }

  private dispatch(): SseFrame | null {
    const frame = this.data.length ? { event: this.event || "message", data: this.data.join("\n"), ...(this.id !== undefined ? { id: this.id } : {}) } : null;
    this.event = "";
    this.data = [];
    return frame;
  }
}

/** Parse a frame's JSON payload; the `event:` name wins over a missing `type`. */
export function parseFrame<T extends { type: string }>(frame: SseFrame): T | null {
  try {
    const value = JSON.parse(frame.data) as Partial<T> | null;
    if (!value || typeof value !== "object") return null;
    return { ...value, type: (value.type as string | undefined) ?? frame.event } as T;
  } catch {
    return null;
  }
}
