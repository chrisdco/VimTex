import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/launch-config";

/**
 * Room links stay crawlable on purpose: the page itself says "noindex", and a
 * crawler that is told to stay away never gets to read that.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
    sitemap: `${siteUrl(process.env)}/sitemap.xml`,
  };
}
