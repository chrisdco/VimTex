import type { Metadata } from "next";
import { RoomsPage } from "@/components/rooms/RoomsPage";
import "./rooms.css";

export const metadata: Metadata = {
  title: "Your rooms — VimTex",
  description: "The VimTex rooms this browser remembers.",
  robots: { index: false },
};

/** Static: the list is read in the browser and never sent anywhere. */
export default function YourRoomsPage() {
  return <RoomsPage />;
}
