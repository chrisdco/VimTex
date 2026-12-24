/** Handing out a room: one copy for each person. Shared by server and browser. */

export const HANDOUT_TITLE_MAX = 50;
export const HANDOUT_PEOPLE_MAX = 200;

export type HandoutCopy = {
  memberId: string;
  name: string;
  roomId: string;
  /** "waiting": the server has not made it yet. "trash": the room is in the team's trash. */
  state: "waiting" | "ready" | "trash";
  /** When this person last opened it. Null: not started. */
  openedAt: number | null;
  /** When the text last changed after the copy was made, by anyone. */
  changedAt: number | null;
  /** This person's own deadline, instead of everyone's. */
  dueAt: number | null;
  /** The deadline passed, and the copy is view only for this person. */
  closed: boolean;
};

export type Handout = {
  id: string;
  title: string;
  madeByName: string;
  madeAt: number;
  dueAt: number | null;
  copies: HandoutCopy[];
};
