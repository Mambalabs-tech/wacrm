"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  ArrowDown,
  ArrowUp,
  FileText,
  Loader2,
  Play,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { uploadAccountMedia } from "@/lib/storage/upload-media";
import { mediaProxyUrl } from "@/lib/storage/media-ref";
import type { PropertyMedia } from "@/lib/properties/types";
import { Button } from "@/components/ui/button";
import { GatedButton } from "@/components/ui/gated-button";
import { useCan } from "@/hooks/use-can";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/avif"];
const VIDEO_TYPES = ["video/mp4"];
const DOCUMENT_TYPES = ["application/pdf"];

const IMAGE_MAX = 5 * 1024 * 1024;
const OTHER_MAX = 16 * 1024 * 1024;

function kindOf(type: string): "image" | "video" | "document" | null {
  if (IMAGE_TYPES.includes(type)) return "image";
  if (VIDEO_TYPES.includes(type)) return "video";
  if (DOCUMENT_TYPES.includes(type)) return "document";
  return null;
}

interface PropertyMediaManagerProps {
  propertyId: string;
  media: PropertyMedia[];
  /** Re-fetch the property so the gallery and manager stay in sync. */
  onChange: () => Promise<void> | void;
}

export function PropertyMediaManager({
  propertyId,
  media,
  onChange,
}: PropertyMediaManagerProps) {
  const t = useTranslations("Properties.media");
  const tToast = useTranslations("Properties.toast");
  const tGate = useTranslations("GatedButton");
  const canEdit = useCan("send-messages");
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const items = [...media].sort((a, b) => a.position - b.position);

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    let uploaded = 0;
    try {
      for (const file of Array.from(files)) {
        const kind = kindOf(file.type);
        if (!kind) {
          toast.error(t("unsupported", { name: file.name }));
          continue;
        }
        const max = kind === "image" ? IMAGE_MAX : OTHER_MAX;
        if (file.size > max) {
          toast.error(
            t("tooLarge", { name: file.name, max: Math.round(max / 1024 / 1024) }),
          );
          continue;
        }

        // Browser → private bucket, under account-<id>/<propertyId>/.
        const { path } = await uploadAccountMedia("property-media", file, {
          subfolder: propertyId,
        });

        // Server re-checks auth, the path prefix, and the property scope.
        const res = await fetch(`/api/properties/${propertyId}/media`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            storage_path: path,
            kind,
            alt_text: file.name,
          }),
        });
        if (!res.ok) {
          const json = (await res.json().catch(() => null)) as
            | { error?: string }
            | null;
          toast.error(json?.error ?? tToast("uploadFailed"));
          continue;
        }
        uploaded += 1;
      }
      if (uploaded > 0) {
        toast.success(t("uploaded"));
        await onChange();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tToast("uploadFailed"));
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function remove(item: PropertyMedia) {
    setBusyId(item.id);
    try {
      const res = await fetch(
        `/api/properties/${propertyId}/media/${item.id}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        toast.error(tToast("removeFailed"));
        return;
      }
      toast.success(t("removed"));
      await onChange();
    } catch {
      toast.error(tToast("removeFailed"));
    } finally {
      setBusyId(null);
    }
  }

  async function move(item: PropertyMedia, direction: -1 | 1) {
    const index = items.findIndex((m) => m.id === item.id);
    const swapWith = items[index + direction];
    if (!swapWith) return;
    setBusyId(item.id);
    try {
      const [a, b] = await Promise.all([
        fetch(`/api/properties/${propertyId}/media/${item.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ position: swapWith.position }),
        }),
        fetch(`/api/properties/${propertyId}/media/${swapWith.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ position: item.position }),
        }),
      ]);
      if (!a.ok || !b.ok) {
        toast.error(tToast("saveFailed"));
        return;
      }
      await onChange();
    } catch {
      toast.error(tToast("saveFailed"));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-border/50 bg-card/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">{t("title")}</h2>
        <GatedButton
          type="button"
          canAct={canEdit}
          gateReason={tGate("reasons.editProperties")}
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="bg-primary text-primary-foreground hover:bg-primary/90"
        >
          {uploading ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Upload className="size-4" />
          )}
          {uploading ? t("uploading") : t("upload")}
        </GatedButton>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={[...IMAGE_TYPES, ...VIDEO_TYPES, ...DOCUMENT_TYPES].join(",")}
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
          {items.map((item, index) => {
            const url = mediaProxyUrl("property-media", item.storage_path);
            return (
              <li
                key={item.id}
                className="group relative overflow-hidden rounded-lg border border-border/50 bg-muted"
              >
                <div className="flex aspect-square w-full items-center justify-center">
                  {item.kind === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={url}
                      alt={item.alt_text || t("image")}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-muted-foreground">
                      {item.kind === "video" ? (
                        <Play className="size-6" />
                      ) : (
                        <FileText className="size-6" />
                      )}
                      <span className="text-[10px]">
                        {item.kind === "video" ? t("video") : t("document")}
                      </span>
                    </span>
                  )}
                </div>

                <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-background/85 p-1 opacity-0 backdrop-blur transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={!canEdit || index === 0 || busyId !== null}
                      onClick={() => move(item, -1)}
                      title={t("moveUp")}
                      className="size-6 text-muted-foreground hover:text-foreground"
                    >
                      <ArrowUp className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={
                        !canEdit || index === items.length - 1 || busyId !== null
                      }
                      onClick={() => move(item, 1)}
                      title={t("moveDown")}
                      className="size-6 text-muted-foreground hover:text-foreground"
                    >
                      <ArrowDown className="size-3.5" />
                    </Button>
                  </div>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    disabled={!canEdit || busyId !== null}
                    onClick={() => remove(item)}
                    title={t("remove")}
                    className="size-6 text-red-400 hover:bg-red-500/10 hover:text-red-300"
                  >
                    {busyId === item.id ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="size-3.5" />
                    )}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
