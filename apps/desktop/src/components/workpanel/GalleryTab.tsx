import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOpenChatFileRef } from "../../hooks/use-preview-target";
import { api } from "../../lib/api";
import { generatedImagesFromResult, type GeneratedImageEntry } from "../../lib/generated-image-payload";
import { useReferencedImageDataUrl } from "../../lib/use-referenced-image-data-url";
import { useAppStore } from "../../stores/app-store";
import { ImageViewer } from "../../features/chat/transcript/ImageViewer";
import { ImageViewerThumbnail, type LocalImageViewerItem } from "../../features/chat/transcript/ImageViewerThumbnail";
import { generatedImageDownloadName } from "../../features/chat/transcript/generated-image-download";
import "./gallery-tab.css";

function useGalleryViewerItem() {
  const { t } = useTranslation();
  const sessionId = useAppStore((state) => state.activeSessionId);
  const openFile = useOpenChatFileRef();
  return useCallback((image: GeneratedImageEntry): LocalImageViewerItem => ({
    kind: "local",
    key: image.path,
    label: t("settings.generatedImage", { index: image.index + 1 }),
    thumbnailText: String(image.index + 1),
    path: image.path,
    mimeType: image.mimeType,
    downloadName: (dataUrl: string) => generatedImageDownloadName(dataUrl, image.index),
    openInSidePanel: () => void openFile(image.path),
    reveal: () => {
      void api.fsReveal(image.path, sessionId ?? undefined).catch(() => {
        useAppStore.getState().showToast(t("settings.imageRevealFailed"), { variant: "error" });
      });
    },
  }), [openFile, sessionId, t]);
}

function GalleryStageImage({
  image,
  item,
  onOpen,
}: {
  image: GeneratedImageEntry;
  item: LocalImageViewerItem;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const dataUrl = useReferencedImageDataUrl(image.path, image.mimeType);
  const label = t("settings.generatedImage", { index: image.index + 1 });
  if (!dataUrl) {
    return (
      <div className="gallery-tab__stage-empty">
        <ImageViewerThumbnail item={item} selected={false} onSelect={onOpen} className="gallery-tab__placeholder" />
      </div>
    );
  }
  return (
    <button
      type="button"
      className="gallery-tab__stage-image"
      title={t("chat.imagePreview.open")}
      aria-label={label}
      onClick={onOpen}
    >
      <img src={dataUrl} alt={label} draggable={false} />
    </button>
  );
}

/**
 * Side-panel gallery of images generated in the active conversation. It shows
 * one image at a time — the newest by default — and the mouse wheel steps to
 * the previous (up) or next (down) image. Clicking opens the zoomable viewer.
 */
export function GalleryTab() {
  const { t } = useTranslation();
  const messages = useAppStore((state) => state.messages);
  const sessionId = useAppStore((state) => state.activeSessionId);
  const [index, setIndex] = useState<number | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const focusReturnRef = useRef<HTMLElement | null>(null);
  const viewerItem = useGalleryViewerItem();
  const images = useMemo(() => {
    const out: Array<GeneratedImageEntry & { key: string }> = [];
    for (const message of messages) {
      if (message.toolName !== "GenerateImages" || !message.toolResult) continue;
      for (const image of generatedImagesFromResult(message.toolResult)) {
        out.push({ ...image, key: `${message.toolCallId ?? message.id}:${image.index}:${image.path}` });
      }
    }
    return out;
  }, [messages]);
  const items = useMemo(() => images.map(viewerItem), [images, viewerItem]);
  const count = images.length;
  const active = count === 0 ? -1 : Math.min(Math.max(index ?? count - 1, 0), count - 1);

  // A new generation (or switching conversation) brings the newest image up.
  useEffect(() => {
    setIndex(null);
    setViewerOpen(false);
  }, [sessionId, count]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || count <= 1) return;
    let wheelDelta = 0;
    let lastStepAt = 0;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      event.preventDefault();
      wheelDelta += event.deltaY;
      const now = performance.now();
      if (Math.abs(wheelDelta) < 24 || now - lastStepAt < 140) return;
      const direction = wheelDelta < 0 ? -1 : 1;
      wheelDelta = 0;
      lastStepAt = now;
      setIndex((current) => {
        const base = current ?? count - 1;
        return Math.min(Math.max(base + direction, 0), count - 1);
      });
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [count]);

  const step = useCallback((direction: -1 | 1) => {
    setIndex((current) => {
      const base = current ?? count - 1;
      return Math.min(Math.max(base + direction, 0), count - 1);
    });
  }, [count]);

  const openViewer = () => {
    if (active < 0) return;
    if (document.activeElement instanceof HTMLElement) {
      focusReturnRef.current = document.activeElement;
    }
    setViewerOpen(true);
  };

  return (
    <div className="gallery-tab">
      <header className="gallery-tab__head">
        <strong>{t("panel.gallery.title")}</strong>
        <small>{t("panel.gallery.count", { count })}</small>
      </header>
      {count === 0 ? (
        <p className="gallery-tab__empty">{t("panel.gallery.empty")}</p>
      ) : (
        <>
          <div ref={stageRef} className="gallery-tab__stage">
            <GalleryStageImage
              image={images[active]}
              item={items[active]}
              onOpen={openViewer}
            />
            {count > 1 ? (
              <>
                <button
                  type="button"
                  className="gallery-tab__nav gallery-tab__nav--prev"
                  aria-label={t("chat.imagePreview.previous")}
                  title={t("chat.imagePreview.previous")}
                  disabled={active <= 0}
                  onClick={() => step(-1)}
                >
                  ‹
                </button>
                <button
                  type="button"
                  className="gallery-tab__nav gallery-tab__nav--next"
                  aria-label={t("chat.imagePreview.next")}
                  title={t("chat.imagePreview.next")}
                  disabled={active >= count - 1}
                  onClick={() => step(1)}
                >
                  ›
                </button>
              </>
            ) : null}
          </div>
          <footer className="gallery-tab__foot">
            <span>{t("chat.imagePreview.position", { current: active + 1, total: count })}</span>
            {count > 1 ? <span>{t("panel.gallery.wheelHint")}</span> : null}
          </footer>
          {viewerOpen && items[active] ? (
            <ImageViewer
              items={items}
              showThumbnails={count > 1}
              selectedIndex={active}
              onSelect={(next) => setIndex(next)}
              onClose={() => setViewerOpen(false)}
              focusReturnRef={focusReturnRef}
            />
          ) : null}
        </>
      )}
    </div>
  );
}