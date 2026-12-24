"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";
import type { TeamInfo } from "@/lib/team/contract";
import type { TeamAction } from "@/lib/team/policy";

export type SectionProps = {
  team: TeamInfo;
  /** Reads the team again, after its name, settings or your role changed. */
  reload: () => void;
};

export type TeamSection = {
  id: string;
  label: string;
  /** Who sees it in the menu. The server decides again on every request. */
  needs: TeamAction;
  group: "work" | "manage";
  View: ComponentType<SectionProps>;
};

/** The team menu. Each section loads only when opened. */
export const SECTIONS: TeamSection[] = [
  {
    id: "rooms",
    label: "Rooms",
    needs: "room.list",
    group: "work",
    View: dynamic(() => import("./sections/RoomsSection")),
  },
  {
    id: "library",
    label: "Library",
    needs: "library.read",
    group: "work",
    View: dynamic(() => import("./sections/LibrarySection")),
  },
  {
    id: "handouts",
    label: "Handouts",
    needs: "room.add",
    group: "work",
    View: dynamic(() => import("./sections/HandoutsSection")),
  },
  {
    id: "people",
    label: "People",
    needs: "member.list",
    group: "work",
    View: dynamic(() => import("./sections/PeopleSection")),
  },
  {
    id: "activity",
    label: "Activity",
    needs: "audit.read",
    group: "manage",
    View: dynamic(() => import("./sections/ActivitySection")),
  },
  {
    id: "connections",
    label: "Connections",
    needs: "integration.manage",
    group: "manage",
    View: dynamic(() => import("./sections/ConnectionsSection")),
  },
  {
    id: "usage",
    label: "Usage and data",
    needs: "usage.read",
    group: "manage",
    View: dynamic(() => import("./sections/UsageSection")),
  },
  {
    id: "settings",
    label: "Settings",
    needs: "team.update",
    group: "manage",
    View: dynamic(() => import("./sections/SettingsSection")),
  },
  {
    id: "you",
    label: "Your sign-in",
    needs: "team.read",
    group: "work",
    View: dynamic(() => import("./sections/YouSection")),
  },
];
