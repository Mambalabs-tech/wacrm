"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { FileText, ImageOff, Play } from "lucide-react";
import { mediaProxyUrl } from "@/lib/storage/media-ref";
import type { PropertyMedia } from "@/lib/properties/types";

/**
 * Detail-page gallery: one large frame plus a thumbnail strip. Only
 * images and videos render inline; documents (a PDF brochure, say) get
 * an icon and open in a new tab. All URLs are media-proxy links, so the
 * bucket stays private.
 */
export function PropertyGallery({
  title,
  media,
}: {
  title: string;
  media: PropertyMedia[];
}) {
  const t = useTranslations("Properties.media");
  const items = useMemo(
    () => [...media].sort((a, b) => a.position - b.position),
    [media],
  );
  const [active, setActive] = useState(0);

  if (items.length === 0) {
    return (
      <div className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-2 rounded-xl border border-border/50 bg-card/60 text-muted-foreground">
        <ImageOff className="size-8" />
        <span className="text-xs">{t("empty")}</span>
      </div>
    );
  }

  const current = items[Math.min(active, items.length - 1)];
  const url = mediaProxyUrl("property-media", current.storage_path);

  return (
    <div className="space-y-2">
      <div className="relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden rounded-xl border border-border/50 bg-card/60">
        {current.kind === "image" && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={url}
            alt={current.alt_text || title}
            className="h-full w-full object-contain"
          />
        )}
        {current.kind === "video" && (
          <video
            key={current.id}
            src={url}
            controls
            className="h-full w-full object-contain"
          >
            <track kind="captions" />
          </video>
        )}
        {current.kind === "document" && (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="flex flex-col items-center gap-2 text-muted-foreground hover:text-foreground"
          >
            <FileText className="size-10" />
            <span className="text-xs">{t("document")}</span>
          </a>
        )}
      </div>

      {items.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {items.map((item, index) => {
            const thumb = mediaProxyUrl("property-media", item.storage_path);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActive(index)}
                aria-label={item.alt_text || title}
                className={`relative size-16 shrink-0 overflow-hidden rounded-lg border transition-colors ${
                  index === active
                    ? "border-primary"
                    : "border-border/50 hover:border-border"
                }`}
              >
                {item.kind === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={thumb}
                    alt={item.alt_text || title}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="flex h-full w-full items-center justify-center bg-muted text-muted-foreground">
                    {item.kind === "video" ? (
                      <Play className="size-5" />
                    ) : (
                      <FileText className="size-5" />
                    )}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
