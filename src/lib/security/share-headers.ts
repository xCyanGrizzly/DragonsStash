import type { Metadata } from "next";

/** Metadata for /share/[token]: a secret, read-only page that must never be indexed. */
export const SHARE_METADATA: Metadata = {
  title: "Shared collection",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};
