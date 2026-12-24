import { sitePage } from "@/lib/site-page";

/** Written once per build and served from the CDN like any file. */
export const dynamic = "force-static";

export const GET = () => sitePage("welcome");
