"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { AppLoadingShell } from "@/components/shells/AppLoadingShell";
import { preloadPanelsWhenIdle } from "@/components/lazy-dialogs";
import {
  DEFAULT_UI_VARIANT,
  loadUiVariant,
  saveUiVariant,
  type UiVariant,
} from "@/lib/ui-variant";

const StudioShell = dynamic(
  () => import("@/components/shells/StudioShell").then((m) => m.StudioShell),
  { ssr: false, loading: () => <AppLoadingShell /> },
);

const ForgeShell = dynamic(
  () => import("@/components/shells/ForgeShell").then((m) => m.ForgeShell),
  { ssr: false, loading: () => <AppLoadingShell /> },
);

export function AppRoot() {
  const [hydrated, setHydrated] = useState(false);
  const [uiVariant, setUiVariant] = useState<UiVariant>(DEFAULT_UI_VARIANT);

  useEffect(() => {
    setUiVariant(loadUiVariant());
    setHydrated(true);
    return preloadPanelsWhenIdle();
  }, []);

  const handleVariantChange = (variant: UiVariant) => {
    saveUiVariant(variant);
    setUiVariant(variant);
  };

  if (!hydrated) {
    return <AppLoadingShell />;
  }

  if (uiVariant === "forge") {
    return (
      <ForgeShell
        uiVariant={uiVariant}
        onUiVariantChange={handleVariantChange}
      />
    );
  }

  return (
    <StudioShell
      uiVariant={uiVariant}
      onUiVariantChange={handleVariantChange}
    />
  );
}
