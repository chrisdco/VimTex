import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/launch-config";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["/", "/welcome", "/manual"].map((path) => ({
    url: siteUrl(process.env) + path,
  }));
}
