"use client";

import { useQuery } from "@tanstack/react-query";

import { getSample, listSamples, readSampleFile, sampleKeys, type SampleFile } from "./api";

/* Files of the deployment: they don't change while the app is open. */
const KEPT = { staleTime: Infinity, gcTime: Infinity } as const;

/** Every sample, featured ones first. */
export function useSamples(enabled = true) {
  return useQuery({ queryKey: sampleKeys.list, queryFn: listSamples, enabled, ...KEPT });
}

/** One sample with its contents. */
export function useSample(id: string) {
  return useQuery({ queryKey: sampleKeys.one(id), queryFn: () => getSample(id), retry: false, ...KEPT });
}

export function useSampleFile(id: string, file: SampleFile, enabled = true) {
  return useQuery({ queryKey: sampleKeys.file(id, file), queryFn: () => readSampleFile(id, file), enabled, retry: false, ...KEPT });
}
