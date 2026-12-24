import type { LinkPolicy } from "./contract.ts";
import type { RoomAccess } from "./policy.ts";

/** Plain sentences about a team room, kept together so they can be checked. */

export const LINK_RULES: { value: LinkPolicy; label: string; means: string }[] = [
  { value: "off", label: "Links are off", means: "Only the team can open the room." },
  { value: "view", label: "Links can view", means: "Anyone with the view link can read it." },
  { value: "edit", label: "Links can view and edit", means: "Anyone with an edit link can change it." },
];

export function linkRuleAllowed(rule: LinkPolicy, most: LinkPolicy): boolean {
  const order = LINK_RULES.map((r) => r.value);
  return order.indexOf(rule) <= order.indexOf(most);
}

/** Who gets in through the team, before any links. */
export function whoCanOpen(members: RoomAccess, teamName: string): string {
  if (members === "none") {
    return `Owners and admins of ${teamName}, and people added to this room by name.`;
  }
  const verb = members === "edit" ? "can edit" : "can read";
  const more = members === "edit" ? "" : " Owners, admins and people given edit access can change it.";
  return `Every member of ${teamName} ${verb} this room.${more} Guests get in only when added by name.`;
}

/** What moving a room into a team does to everything that exists now. */
export function whatMoveChanges(rule: LinkPolicy): string[] {
  const links: Record<LinkPolicy, string[]> = {
    off: [
      "Every edit link and view link stops working. People here by link are disconnected.",
      "Embeds on other pages stop showing the note.",
    ],
    view: [
      "Edit links stop working. People using one are disconnected.",
      "View-only links and embeds keep working.",
    ],
    edit: ["Edit links, view-only links and embeds keep working."],
  };
  return [
    ...links[rule],
    "The text, chat and saved versions stay as they are.",
    "The room stays for as long as the team uses it. Its own expiry time no longer counts.",
  ];
}
