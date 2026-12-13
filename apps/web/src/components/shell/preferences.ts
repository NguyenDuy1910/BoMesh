"use client";

import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { isLang } from "@/i18n/messages";
import { api, call, type Schema } from "@/lib/api/client";
import { hasStoredLanguage, onLanguageChange, setLanguage } from "@/lib/i18n";
import { useSession } from "@/lib/session";
import {
  fromRemoteAppearance,
  hasStoredAppearance,
  onAppearanceChange,
  setAppearance,
  toRemoteAppearance,
  type AppearanceState,
} from "@/lib/theme";
import { preferencesQuery, preferencesQueryKey } from "@/lib/workspace";

/**
 * The caller's account preferences (`users/me/preferences`): language, appearance, work steps and email
 * notifications. Language and appearance apply on this device at once and are saved to the account, so a new device
 * starts with them; a device's own choice wins.
 */
export type UserPreferences = Schema<"UserPreferences">;

/** Shares its cache entry with workspace resolution (`lib/workspace`), so the shell reads it once. */
export function useMyPreferences(enabled = true) {
  const session = useSession();
  return useQuery({ ...preferencesQuery(session?.user.name), enabled: enabled && Boolean(session) });
}

/** Whether answers show their work steps (Preferences → "Show how answers were found"). Defaults to on. */
export function useShowWorkSteps(): boolean {
  return useMyPreferences().data?.showWorkSteps !== false;
}

/** PATCH with an explicit mask; the cached preferences take the response. */
export async function updateMyPreferences(
  queryClient: QueryClient,
  body: Partial<UserPreferences>,
  updateMask: string,
): Promise<UserPreferences> {
  const saved = await call(
    api.PATCH("/api/v1/users/{user}/preferences", { params: { path: { user: "me" }, query: { updateMask } }, body }),
  );
  queryClient.setQueriesData({ queryKey: preferencesQueryKey }, saved);
  return saved;
}

let appearanceTimer: number | undefined;

/**
 * Keeps device and account in step: a device without its own language or appearance adopts the account's; changes
 * the person makes are saved back (appearance debounced, since the hue slider and theme cards change it often). Off
 * for a visitor.
 */
export function usePreferencesSync(enabled: boolean): void {
  const queryClient = useQueryClient();
  const { data } = useMyPreferences(enabled);

  useEffect(() => {
    if (!enabled || !data || hasStoredAppearance()) return;
    const remote = fromRemoteAppearance(data.appearance);
    if (remote) setAppearance(remote, "sync");
  }, [enabled, data]);

  useEffect(() => {
    if (!enabled || !data || hasStoredLanguage()) return;
    if (isLang(data.languageCode)) setLanguage(data.languageCode, "sync");
  }, [enabled, data]);

  useEffect(() => {
    if (!enabled) return;
    return onLanguageChange((lang, source) => {
      if (source === "person") void updateMyPreferences(queryClient, { languageCode: lang }, "languageCode").catch(() => undefined);
    });
  }, [enabled, queryClient]);

  useEffect(() => {
    if (!enabled) return;
    return onAppearanceChange((next: AppearanceState) => {
      window.clearTimeout(appearanceTimer);
      appearanceTimer = window.setTimeout(() => {
        void updateMyPreferences(queryClient, { appearance: toRemoteAppearance(next) }, "appearance").catch(() => undefined);
      }, 800);
    });
  }, [enabled, queryClient]);
}
