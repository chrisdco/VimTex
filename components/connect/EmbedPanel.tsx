"use client";

import { useEffect, useState } from "react";
import {
  buildEmbedCode,
  buildEmbedUrl,
  EMBED_HEIGHTS,
  EMBED_THEMES,
  type EmbedSize,
  type EmbedTheme,
} from "@/lib/embed-link";
import { fetchRoomMeta, type RoomMetaPublic } from "@/lib/room-meta";
import { notify } from "@/lib/toasts";

type EmbedPanelProps = {
  roomId: string;
  viewToken: string;
  onBack: () => void;
};

const SIZES = Object.keys(EMBED_HEIGHTS) as EmbedSize[];
const label = (value: string) => value[0]!.toUpperCase() + value.slice(1);

/** "Embed" step of the share sheet: iframe code for a read-only live view. */
export function EmbedPanel({ roomId, viewToken, onBack }: EmbedPanelProps) {
  const [theme, setTheme] = useState<EmbedTheme>("auto");
  const [size, setSize] = useState<EmbedSize>("medium");
  const [meta, setMeta] = useState<RoomMetaPublic | null>(null);

  useEffect(() => {
    let current = true;
    fetchRoomMeta(roomId).then(
      (next) => current && setMeta(next),
      () => {
        // Only used for the hints below; the code is still right without it.
      },
    );
    return () => {
      current = false;
    };
  }, [roomId]);

  const url = buildEmbedUrl(window.location.origin, roomId, viewToken, theme);
  const code = buildEmbedCode(url, EMBED_HEIGHTS[size]);

  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify.success(done);
    } catch {
      notify.error("Could not copy. Select the code and copy it yourself.");
    }
  };

  return (
    <div>
      <p className="mb-3 text-sm leading-relaxed text-mute">
        Shows the note live on another page. Anyone who can see that page can
        read the note, but not edit it.
      </p>
      {meta?.requiresPassword ? (
        <p className="mb-3 text-sm leading-relaxed text-ink" role="status">
          This room has a password, so an embed will only show a locked message.
          Remove the password in Room settings to embed it.
        </p>
      ) : meta?.expiresAt ? (
        <p className="mb-3 text-sm leading-relaxed text-mute">
          This room expires on {new Date(meta.expiresAt).toLocaleDateString()}.
          The embed stops then.
        </p>
      ) : null}
      <div className="mb-3 flex flex-wrap gap-x-6 gap-y-3">
        <Choice name="Theme" options={EMBED_THEMES} value={theme} onChange={setTheme} />
        <Choice name="Height" options={SIZES} value={size} onChange={setSize} />
      </div>
      <textarea
        readOnly
        rows={4}
        value={code}
        aria-label="Embed code"
        spellCheck={false}
        className="mb-4 block w-full resize-none break-all rounded-2xl border border-ink/[0.08] bg-ink/[0.04] px-3.5 py-2.5 font-mono text-xs leading-relaxed text-ink outline-none focus:border-ink/20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
        onFocus={(e) => e.currentTarget.select()}
      />
      <button
        type="button"
        data-autofocus
        className="inline-flex h-10 w-full items-center justify-center rounded-full bg-ink text-sm font-medium text-[color:var(--on-primary)]"
        onClick={() => void copy(code, "Embed code copied")}
      >
        Copy embed code
      </button>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          className="inline-flex h-10 flex-1 items-center justify-center rounded-full bg-ink/[0.06] text-sm font-medium text-ink hover:bg-ink/[0.1]"
          onClick={onBack}
        >
          Back
        </button>
        <button
          type="button"
          title="For apps that ask for a link instead of code, such as Notion"
          className="inline-flex h-10 flex-1 items-center justify-center rounded-full bg-ink/[0.06] text-sm font-medium text-ink hover:bg-ink/[0.1]"
          onClick={() => void copy(url, "Embed link copied")}
        >
          Copy link only
        </button>
      </div>
    </div>
  );
}

function Choice<T extends string>({
  name,
  options,
  value,
  onChange,
}: {
  name: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-xs text-mute">{name}</legend>
      <div className="flex rounded-full bg-ink/[0.045] p-0.5">
        {options.map((option) => (
          <label
            key={option}
            className="cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium text-mute has-checked:bg-ink/[0.12] has-checked:text-ink has-focus-visible:outline-2 has-focus-visible:outline-focus"
          >
            <input
              type="radio"
              className="sr-only"
              name={`embed-${name}`}
              checked={value === option}
              onChange={() => onChange(option)}
            />
            {label(option)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
