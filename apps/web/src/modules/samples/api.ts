/**
 * Samples (`openapi.yaml` ListSamples, GetSample, ReadSampleFile, CopySample): finished examples of what the assistant makes,
 * shipped with the deployment. Reading them needs no account and belongs to no workspace; CopySample makes the caller's own
 * private copies when they want to change one or run it again.
 */
import { api, apiUrl, call, listAll, rawFetch, resourceId, type Schema } from "@/lib/api/client";

export type Sample = Schema<"Sample">;
export type SampleKind = NonNullable<Sample["kind"]>;
export type SampleCitation = Schema<"SampleCitation">;
export type SampleFile = "SOURCE" | "SOURCE_COVER" | "REPORT_PDF" | "REPORT_DOCX";

/** Outside every workspace: the same samples whichever one is open. */
export const sampleKeys = {
  list: ["samples"] as const,
  one: (id: string) => ["samples", id] as const,
  file: (id: string, file: SampleFile) => ["samples", id, file] as const,
};

export function listSamples(): Promise<Sample[]> {
  return listAll(
    (pageToken) => call(api.GET("/api/v1/samples", { params: { query: { pageSize: 100, pageToken } } })),
    (page) => page.samples,
  );
}

export function getSample(sample: string): Promise<Sample> {
  return call(api.GET("/api/v1/samples/{sample}", { params: { path: { sample } } }));
}

export async function readSampleFile(sample: string, file: SampleFile): Promise<Blob> {
  return (await rawFetch(`/api/v1/samples/${encodeURIComponent(sample)}:readFile?file=${file}`)).blob();
}

/** The picture of a page of the source; public, so an `img` reads it. */
export const sampleCoverUrl = (sample: string): string => apiUrl(`/api/v1/samples/${encodeURIComponent(sample)}:readFile?file=SOURCE_COVER`);

/** The caller's private copy of the source (My files) and, with `includeResult`, of the quiz or report. */
export function copySample(workspace: string, sample: string, includeResult: boolean): Promise<Schema<"CopySampleResponse">> {
  return call(api.POST("/api/v1/workspaces/{workspace}:copySample", { params: { path: { workspace } }, body: { sample: `samples/${sample}`, includeResult } }));
}

/** `samples/{id}` → `id`. */
export const sampleId = (s: Pick<Sample, "name">): string => resourceId(s.name);
export const sampleHref = (s: Pick<Sample, "name">): string => `/samples/${sampleId(s)}`;
