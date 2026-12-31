"use client";

import { useState } from "react";
import { TemplateVariablesDialog } from "@/components/TemplateVariablesDialog";
import { loadDisplayName } from "@/lib/collab";
import { deriveDocumentTitle } from "@/lib/document-title";
import { loadRoomAccess } from "@/lib/room-access";
import { teamFetch } from "@/lib/team/client";
import type { TeamTemplate } from "@/lib/team/library";
import {
  buildTemplateDefaults,
  extractTemplateVariables,
  fillTemplateVariables,
  type SessionTemplate,
} from "@/lib/templates";

/** A whole page load: the editor reads its room from the address once. */
function loadPage(url: string): void {
  window.location.assign(url);
}

/** Makes a room in the team from a template, asking for its {{values}} first. */
export function useStartFromTemplate(teamId: string) {
  /** The template being worked on, so its button can say so. */
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<{
    template: SessionTemplate;
    defaults: Record<string, string>;
  } | null>(null);

  const attempt = async (id: string, work: () => Promise<void>) => {
    setBusy(id);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The room could not be made.");
      setBusy(null);
    }
  };

  const makeRoom = async (label: string, text: string) => {
    const { createRoomHolding } = await import("@/lib/create-room-with-text");
    const { roomId, edit } = await createRoomHolding(text);
    const found = deriveDocumentTitle(text);
    const title = found === "Untitled" ? label : found;
    await teamFetch(teamId, "/rooms", {
      method: "POST",
      body: { roomId, edit, owner: loadRoomAccess(roomId)?.owner, title },
    });
    loadPage(`/?${new URLSearchParams({ room: roomId, team: teamId })}`);
  };

  const start = (template: TeamTemplate) =>
    attempt(template.id, async () => {
      const { content } = await teamFetch<{ content: string }>(
        teamId,
        `/library/templates/${template.id}`,
      );
      const variables = extractTemplateVariables(content);
      if (variables.length === 0) return makeRoom(template.title, content);
      setBusy(null);
      setAsking({
        template: { id: template.id, label: template.title, hint: template.note, content },
        defaults: buildTemplateDefaults(variables, loadDisplayName() ?? undefined),
      });
    });

  const dialog = asking ? (
    <TemplateVariablesDialog
      open
      template={asking.template}
      defaults={asking.defaults}
      onClose={() => setAsking(null)}
      onSubmit={(values) => {
        const { id, label, content } = asking.template;
        setAsking(null);
        void attempt(id, () => makeRoom(label, fillTemplateVariables(content, values)));
      }}
    />
  ) : null;

  return { start, busy, error, dialog };
}
