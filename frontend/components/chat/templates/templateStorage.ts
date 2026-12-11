"use client";

import { createContext, useCallback, useContext } from "react";

/**
 * Template boards in channels are kept in this browser. The scope (workspace + channel) keeps
 * every channel's board separate even when several use the same template.
 */
const TemplateStorageScope = createContext<string>("");

export const TemplateStorageProvider = TemplateStorageScope.Provider;

export function useTemplateStorageKey() {
  const scope = useContext(TemplateStorageScope);
  return useCallback(
    (templateId: string, suffix: string) => `template_${scope ? `${scope}:` : ""}${templateId}_${suffix}`,
    [scope],
  );
}
