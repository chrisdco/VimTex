"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { themeHost } from "@/lib/theme-host";
import {
  AI_KEYS,
  AI_PROVIDERS,
  CUSTOM_MODEL_PATTERN,
  providerForModel,
  type AiModelId,
} from "@/lib/ai-providers";
import {
  hasUserAiKey,
  loadUserAiKey,
  saveUserAiKey,
  type AiKeyBackend,
} from "@/lib/ai-keys";
import { loadCustomModels, saveCustomModels } from "@/lib/ai-custom-models";
import { ChevronIcon } from "@/components/chat/icons";
import {
  modelBrandLogo,
  providerLogo,
} from "@/components/chat/provider-logos";

type ChatModelPickerProps = {
  model: AiModelId;
  onChange: (model: AiModelId) => void;
  disabled?: boolean;
  /** Studio uses breeze accent; Forge keeps muted chrome. */
  variant?: "studio" | "forge";
};

type AnchorRect = {
  top: number;
  right: number;
};

type KeyEditorProps = {
  backend: AiKeyBackend;
  label: string;
  placeholder: string;
  keyUrl: string;
  hasKey: boolean;
  onChanged: () => void;
};

function shortTriggerLabel(label: string): string {
  if (label.length <= 16) return label;
  return `${label.slice(0, 15)}…`;
}

function KeyEditor({
  backend,
  label,
  placeholder,
  keyUrl,
  hasKey,
  onChanged,
}: KeyEditorProps) {
  const [show, setShow] = useState(false);
  const [draft, setDraft] = useState("");

  const [test, setTest] = useState<"" | "busy" | "ok" | { error: string }>("");

  const runTest = async () => {
    const apiKey = loadUserAiKey(backend);
    setTest("busy");
    let result: typeof test;
    try {
      const res = await fetch("/api/chat/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ backend, apiKey }),
      });
      const data = (await res.json()) as { error?: string };
      result = res.ok ? "ok" : { error: data.error ?? "That didn’t work." };
    } catch {
      result = { error: "Couldn’t reach VimTex. Check your connection." };
    }
    // The key was changed or removed meanwhile: this answer isn't about it.
    if (loadUserAiKey(backend) === apiKey) setTest(result);
  };

  const save = () => {
    setTest("");
    saveUserAiKey(draft, backend);
    onChanged();
    setShow(false);
    setDraft("");
  };

  const remove = () => {
    setTest("");
    saveUserAiKey("", backend);
    onChanged();
    setShow(false);
    setDraft("");
  };

  return (
    <div className="vt-chat-model-menu__key">
      {hasKey ? (
        <>
          <div className="vt-chat-model-menu__key-actions">
            <button
              type="button"
              className="vt-chat-model-menu__key-link"
              onClick={() => setShow((v) => !v)}
            >
              {show ? "Cancel" : `Change ${label}`}
            </button>
            <button
              type="button"
              className="vt-chat-model-menu__key-link"
              onClick={remove}
            >
              Remove
            </button>
            <button
              type="button"
              className="vt-chat-model-menu__key-link"
              aria-label={`Test ${label}`}
              disabled={test === "busy"}
              onClick={() => void runTest()}
            >
              {test === "busy" ? "Testing…" : "Test"}
            </button>
          </div>
          <p role="status" className="vt-chat-model-menu__key-status">
            {test === "ok"
              ? `${label} works.`
              : typeof test === "object"
                ? test.error
                : null}
          </p>
          {show ? (
            <div className="vt-chat-model-menu__key-row">
              <input
                type="password"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={placeholder}
                autoComplete="off"
                spellCheck={false}
                className="vt-chat-model-menu__key-input"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    save();
                  }
                }}
              />
              <button
                type="button"
                className="vt-chat-model-menu__key-save"
                onClick={save}
              >
                Save
              </button>
            </div>
          ) : null}
        </>
      ) : show ? (
        <>
        <div className="vt-chat-model-menu__key-row">
          <input
            type="password"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            className="vt-chat-model-menu__key-input"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                save();
              }
            }}
          />
          <button
            type="button"
            className="vt-chat-model-menu__key-save"
            onClick={save}
          >
            Save
          </button>
        </div>
        <a
          href={keyUrl}
          target="_blank"
          rel="noreferrer"
          className="vt-chat-model-menu__key-link"
        >
          Get a key
        </a>
        </>
      ) : (
        <button
          type="button"
          className="vt-chat-model-menu__key-link"
          onClick={() => setShow(true)}
        >
          Add {label}
        </button>
      )}
    </div>
  );
}

export function ChatModelPicker({
  model,
  onChange,
  disabled,
  variant = "forge",
}: ChatModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [keysSet, setKeysSet] = useState<readonly AiKeyBackend[]>([]);
  const [showCustom, setShowCustom] = useState(false);
  const [customDraft, setCustomDraft] = useState("");
  const [customModels, setCustomModels] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [anchor, setAnchor] = useState<AnchorRect | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const menuId = useId();

  const refreshKeys = () => {
    setKeysSet(
      AI_KEYS.map((k) => k.backend).filter((backend) => hasUserAiKey(backend)),
    );
  };

  useEffect(() => {
    refreshKeys();
    setCustomModels(loadCustomModels());
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onScroll = (event: Event) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    const focusTimer = window.setTimeout(() => {
      searchRef.current?.focus();
    }, 0);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  const currentProvider = providerForModel(model);
  const currentLabel =
    currentProvider.models.find((m) => m.id === model)?.label ?? model;
  const coloredLogos = variant === "studio";
  const q = query.trim().toLowerCase();

  const filteredProviders = useMemo(() => {
    if (!q) return AI_PROVIDERS;
    return AI_PROVIDERS.map((provider) => ({
      ...provider,
      models: provider.models.filter(
        (m) =>
          m.label.toLowerCase().includes(q) ||
          m.id.toLowerCase().includes(q) ||
          provider.label.toLowerCase().includes(q),
      ),
    })).filter((provider) => provider.models.length > 0);
  }, [q]);

  const filteredCustom = useMemo(() => {
    if (!q) return customModels;
    return customModels.filter((slug) => slug.toLowerCase().includes(q));
  }, [customModels, q]);

  const toggleOpen = () => {
    const next = !open;
    if (next) {
      const rect = rootRef.current
        ?.querySelector<HTMLElement>("button")
        ?.getBoundingClientRect();
      if (!rect) return;
      setAnchor({ top: rect.top, right: rect.right });
      setQuery("");
      setShowCustom(false);
    }
    setOpen(next);
  };

  const selectModel = (next: AiModelId) => {
    onChange(next);
    setOpen(false);
  };

  const handleAddCustom = () => {
    const slug = customDraft.trim();
    if (!CUSTOM_MODEL_PATTERN.test(slug)) return;
    const next = customModels.includes(slug)
      ? customModels
      : [...customModels, slug];
    saveCustomModels(next);
    setCustomModels(next);
    selectModel(slug);
    setCustomDraft("");
    setShowCustom(false);
  };

  const handleRemoveCustom = (slug: string) => {
    const next = customModels.filter((s) => s !== slug);
    saveCustomModels(next);
    setCustomModels(next);
  };

  const menuStyle: CSSProperties | undefined = anchor
    ? {
        position: "fixed",
        right: Math.max(8, window.innerWidth - anchor.right),
        bottom: window.innerHeight - anchor.top + 6,
        zIndex: 999,
        width: "min(15.5rem, calc(100vw - 2rem))",
        maxHeight: "min(56vh, 22rem)",
        overflowY: "auto",
      }
    : undefined;

  const showByokCustom =
    !q ||
    "custom".includes(q) ||
    "your key".includes(q) ||
    filteredCustom.length > 0;

  return (
    <div
      ref={rootRef}
      className={
        variant === "studio"
          ? "relative min-w-0 vt-chat-model-picker-wrap--studio"
          : "relative min-w-0"
      }
    >
      <button
        type="button"
        disabled={disabled}
        className={
          variant === "studio"
            ? "vt-chat-model-picker vt-chat-model-picker--studio"
            : "vt-chat-model-picker"
        }
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Model: ${currentLabel}`}
        title={`Model: ${currentLabel}`}
        onClick={toggleOpen}
      >
        <span className="vt-chat-model-picker__logo" aria-hidden>
          {modelBrandLogo(model, { colored: coloredLogos }) ??
            providerLogo(currentProvider.id, { colored: coloredLogos })}
        </span>
        <span className="vt-chat-model-picker__label">
          {shortTriggerLabel(currentLabel)}
        </span>
        <ChevronIcon className={open ? "rotate-180" : ""} />
      </button>

      {open && anchor
        ? createPortal(
            <div
              id={menuId}
              ref={menuRef}
              role="listbox"
              aria-label="AI model"
              style={menuStyle}
              className={
                variant === "studio"
                  ? "vt-elevated--sm vt-dropdown vt-chat-model-menu vt-chat-model-menu--studio"
                  : "vt-elevated--sm vt-dropdown vt-chat-model-menu"
              }
            >
              <div className="vt-chat-model-menu__search">
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search models…"
                  className="vt-chat-model-menu__search-input"
                  aria-label="Search models"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>

              {filteredProviders.map((provider) => {
                const providerLocked =
                  provider.keySource === "user" && !keysSet.includes(provider.backend);
                return (
                  <div key={provider.id} className="vt-chat-model-menu__group">
                    <p className="vt-chat-model-menu__group-label">
                      <span
                        className="vt-chat-model-menu__group-logo"
                        aria-hidden
                      >
                        {providerLogo(provider.id, { colored: coloredLogos })}
                      </span>
                      {provider.label}
                      {provider.keySource === "user" ? (
                        <span
                          className={
                            !providerLocked
                              ? "vt-chat-model-menu__key-dot vt-chat-model-menu__key-dot--on"
                              : "vt-chat-model-menu__key-dot"
                          }
                          title={providerLocked ? "No key" : "Key set"}
                          aria-hidden
                        />
                      ) : null}
                    </p>
                    <ul className="vt-chat-model-menu__list">
                      {provider.models.map((m) => {
                        const brand =
                          provider.id === "byok-openrouter"
                            ? modelBrandLogo(m.id, { colored: coloredLogos })
                            : null;
                        return (
                          <li key={m.id}>
                            <button
                              type="button"
                              role="option"
                              aria-selected={m.id === model}
                              disabled={providerLocked}
                              className={
                                m.id === model
                                  ? "vt-chat-model-menu__item vt-chat-model-menu__item--active"
                                  : providerLocked
                                    ? "vt-chat-model-menu__item vt-chat-model-menu__item--disabled"
                                    : "vt-chat-model-menu__item"
                              }
                              onClick={() => selectModel(m.id)}
                            >
                              {brand ? (
                                <span
                                  className="vt-chat-model-menu__item-logo"
                                  aria-hidden
                                >
                                  {brand}
                                </span>
                              ) : null}
                              <span className="vt-chat-model-menu__name">
                                {m.label}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                      {provider.id === "byok-openrouter"
                        ? filteredCustom.map((slug) => (
                            <li
                              key={slug}
                              className="vt-chat-model-menu__custom"
                            >
                              <button
                                type="button"
                                role="option"
                                aria-selected={slug === model}
                                disabled={providerLocked}
                                className={
                                  slug === model
                                    ? "vt-chat-model-menu__item vt-chat-model-menu__item--active"
                                    : providerLocked
                                      ? "vt-chat-model-menu__item vt-chat-model-menu__item--disabled"
                                      : "vt-chat-model-menu__item"
                                }
                                onClick={() => selectModel(slug)}
                              >
                                <span className="vt-chat-model-menu__name">
                                  {slug}
                                </span>
                              </button>
                              <button
                                type="button"
                                className="vt-chat-model-menu__custom-remove"
                                aria-label={`Remove ${slug}`}
                                title="Remove"
                                onClick={() => handleRemoveCustom(slug)}
                              >
                                ×
                              </button>
                            </li>
                          ))
                        : null}
                    </ul>
                  </div>
                );
              })}

              {filteredProviders.length === 0 && filteredCustom.length === 0 ? (
                <p className="vt-chat-model-menu__empty">No models match</p>
              ) : null}

              {!q ? (
                <div className="vt-chat-model-menu__group">
                  <p className="vt-chat-model-menu__group-label">
                    Keys
                    <span className="vt-chat-model-menu__key-dots" aria-hidden>
                      {AI_KEYS.map(({ backend, name }) => (
                        <span
                          key={backend}
                          className={
                            keysSet.includes(backend)
                              ? "vt-chat-model-menu__key-dot vt-chat-model-menu__key-dot--on"
                              : "vt-chat-model-menu__key-dot"
                          }
                          title={`${name} key ${keysSet.includes(backend) ? "set" : "missing"}`}
                        />
                      ))}
                    </span>
                  </p>
                  {AI_KEYS.map(({ backend, name, placeholder, keyUrl }) => (
                    <KeyEditor
                      key={backend}
                      backend={backend}
                      label={`${name} key`}
                      placeholder={placeholder}
                      keyUrl={keyUrl}
                      hasKey={keysSet.includes(backend)}
                      onChanged={refreshKeys}
                    />
                  ))}
                </div>
              ) : null}

              {showByokCustom && !q ? (
                <div className="vt-chat-model-menu__group">
                  <div className="vt-chat-model-menu__key">
                    {showCustom ? (
                      <div className="vt-chat-model-menu__key-row">
                        <input
                          type="text"
                          value={customDraft}
                          onChange={(e) => setCustomDraft(e.target.value)}
                          placeholder="provider/model"
                          autoComplete="off"
                          spellCheck={false}
                          className="vt-chat-model-menu__key-input"
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleAddCustom();
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="vt-chat-model-menu__key-save"
                          onClick={handleAddCustom}
                        >
                          Add
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="vt-chat-model-menu__key-link"
                        onClick={() => setShowCustom(true)}
                      >
                        Custom model…
                      </button>
                    )}
                  </div>
                </div>
              ) : null}
            </div>,
            themeHost(),
          )
        : null}
    </div>
  );
}
