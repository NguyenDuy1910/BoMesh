import { batched } from "@/lib/api/batch";
import { api, call, statusError, type Schema } from "@/lib/api/client";

type Query = Schema<"ResourceCountQuery">;

/** The most queries one CountWorkspaceResources takes. */
const MAX_QUERIES = 100;

const count = batched<Query, number>(async (workspace, queries) => {
  const { counts } = await call(api.POST("/api/v1/workspaces/{workspace}:countResources", { params: { path: { workspace } }, body: { queries } }));
  return counts.map((c) => (c.error ? statusError(c.error) : (c.totalSize ?? 0)));
}, MAX_QUERIES);

/**
 * How many resources of `collection` match `filter` (its List method's filter): a list's `totalSize` without its rows.
 * Every count a page asks for at once is one request; one that is refused fails alone.
 */
export function countResources(workspace: string, collection: Query["collection"], filter: string): Promise<number> {
  return count(workspace, { collection, filter });
}
