/** Reading a share address: used by the sign-in return path on every route, so it imports nothing (no shares catalog). */

/** The token of a `/s/{token}` path (the last segment), or null. */
export function shareToken(pathname: string): string | null {
  const m = /^\/s\/([^/?#]+)\/?$/.exec(pathname);
  return m ? decodeURIComponent(m[1]) : null;
}
