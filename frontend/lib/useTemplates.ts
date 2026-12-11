"use client";

import { useEffect, useState } from "react";
import { API_URL, getAuthHeaders, readApiError } from "./apis";
import { ChannelTemplate, channelTemplates, mergeTemplates, templateBoardLists } from "./templateConfig";

/** Built-in and admin-defined templates (the built-in ones are available immediately). */
export function useTemplates(): ChannelTemplate[] {
  const [templates, setTemplates] = useState<ChannelTemplate[]>(channelTemplates);
  useEffect(() => {
    fetch(`${API_URL}/admin/templates`, { headers: getAuthHeaders() })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) setTemplates(mergeTemplates(data));
      })
      .catch(() => undefined);
  }, []);
  return templates;
}

/** Creates a real workspace board laid out like the template; returns the new board's id. */
export async function createBoardFromTemplate(template: ChannelTemplate): Promise<number> {
  const lists = templateBoardLists(template);
  const res = await fetch(`${API_URL}/boards`, {
    method: "POST",
    headers: getAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      title: template.templateConfig?.boardName || template.name,
      description: template.tagline || undefined,
      bgGradient: template.bannerGradient || undefined,
      ...(lists.length > 0 ? { lists } : {}),
    }),
  });
  if (!res.ok) throw new Error(await readApiError(res, "The board could not be created"));
  const board = await res.json();
  return board.id;
}
