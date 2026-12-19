import { useLatest } from "../../utils/hooks/useLatest";
import { useTranslation } from "react-i18next";
import { useCallback, useEffect, useRef, useState } from "react";
import "./imageViewer.css";
import { saveAs } from "file-saver";
import { getIframeDoc } from "../../utils/reader/docUtil";
import {
  getShortcutConfig,
  isNextPageKey,
  isPrevPageKey,
  matchShortcut,
} from "../../utils/reader/shortcutUtil";
import toast from "react-hot-toast";
import { useAppStore } from "../../store/useAppStore";
import { throttle } from "../../utils/common";

export interface ImageViewerProps {
  rendition: any;
  isShow: boolean;
  handleLeaveReader: (position: string) => void;
  handleEnterReader: (position: string) => void;
}

export interface ImageViewerStates {
  isShowImage: boolean;
  isShowOperation: boolean;
  imageRatio: string;
  imageName: string;
  zoomIndex: number;
  rotateIndex: number;
  imageList: string[];
  currentIndex: number;
}

declare var window: any;
declare var ClipboardItem: any;

const NAV_LOCK_MS = 100;
const WHEEL_NAV_INTERVAL_MS = 240;
const ZOOM_FACTOR = 1.25;

const findImageIndex = (href: string, list: string[]) => {
  if (!href || !list.length) return 0;
  const name = href.split("/").pop() || href;
  const index = list.findIndex(
    (url) => url === href || url.split("/").pop() === name
  );
  return index >= 0 ? index : 0;
};

const ImageViewer = (props: ImageViewerProps) => {
  const currentBook = useAppStore((s) => s.book.currentBook);
  const readerMode = useAppStore((s) => s.reader.readerMode);
  const { t } = useTranslation();
  const [state, setState] = useState<ImageViewerStates>({
    isShowImage: false,
    isShowOperation: true,
    imageRatio: "horizontal",
    imageName: "",
    zoomIndex: 0,
    rotateIndex: 0,
    imageList: [],
    currentIndex: 0,
  });

  const stateRef = useLatest(state);
  const propsRef = useLatest(props);
  const lockRef = useRef(false);
  const previewRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const thumbnailStripRef = useRef<HTMLDivElement>(null);
  const baseWidthRef = useRef(0);

  const showAt = useCallback((index: number, list?: string[]) => {
    const targetList = list ?? stateRef.current.imageList;
    if (index < 0 || index >= targetList.length) return;
    const image = imageRef.current;
    if (!image) return;

    image.style.visibility = "hidden";
    image.style.removeProperty("margin-top");
    image.style.removeProperty("transform");
    image.style.removeProperty("height");
    image.style.removeProperty("width");

    if (previewRef.current) {
      previewRef.current.scrollTop = 0;
      previewRef.current.scrollLeft = 0;
    }

    const url = targetList[index];
    const loader = new Image();
    loader.onload = () => {
      const horizontal = loader.naturalWidth / loader.naturalHeight > 1;
      const content = image.parentElement;
      const paddingBottom = content
        ? parseFloat(getComputedStyle(content).paddingBottom) || 0
        : 0;
      const scale = Math.min(
        1,
        window.innerWidth / loader.naturalWidth,
        Math.max(window.innerHeight - paddingBottom, 1) / loader.naturalHeight
      );
      const baseWidth = Math.max(1, Math.round(loader.naturalWidth * scale));
      baseWidthRef.current = baseWidth;
      setState((prev) => ({
        ...prev,
        imageList: targetList,
        currentIndex: index,
        imageRatio: horizontal ? "horizontal" : "vertical",
        zoomIndex: 0,
        rotateIndex: 0,
      }));
      image.style.width = `${baseWidth}px`;
      image.style.visibility = "";
    };
    loader.src = url;
    image.src = url;
  }, []);

  const loadChapterImages = useCallback(async (direction: "next" | "prev") => {
    const { rendition } = propsRef.current;
    while (true) {
      const prevChapterDocIndex =
        rendition.getPosition()?.chapterDocIndex || "";
      await rendition[direction === "next" ? "nextChapter" : "prevChapter"]();
      if (
        (rendition.getPosition()?.chapterDocIndex || "") === prevChapterDocIndex
      ) {
        return null;
      }
      const list = (await rendition.getImageList?.()) || [];
      if (list.length) return list;
    }
  }, []);

  const shiftImage = useCallback(
    async (step: number) => {
      if (lockRef.current || !stateRef.current.isShowImage) return;
      lockRef.current = true;
      try {
        const { imageList, currentIndex } = stateRef.current;
        const next = currentIndex + step;
        if (next >= 0 && next < imageList.length) {
          showAt(next);
          return;
        }
        const list = await loadChapterImages(step > 0 ? "next" : "prev");
        if (!list) {
          toast(t("No more images"));
          return;
        }
        showAt(step > 0 ? 0 : list.length - 1, list);
      } finally {
        setTimeout(() => (lockRef.current = false), NAV_LOCK_MS);
      }
    },
    [loadChapterImages, showAt]
  );

  const hideImage = useCallback((event?: any) => {
    event?.preventDefault?.();
    const image = imageRef.current;
    if (image) {
      image.removeAttribute("src");
      image.style.removeProperty("margin-top");
      image.style.removeProperty("transform");
      image.style.removeProperty("width");
      image.style.removeProperty("height");
      image.style.removeProperty("visibility");
    }
    baseWidthRef.current = 0;
    setState((prev) => ({
      ...prev,
      isShowImage: false,
      isShowOperation: true,
      imageList: [],
      currentIndex: 0,
      zoomIndex: 0,
      rotateIndex: 0,
    }));
  }, []);

  const handleKeyDown = useCallback(
    async (event: Event) => {
      if (!stateRef.current.isShowImage) return;
      const keyEvent = event as KeyboardEvent;
      const tag = (keyEvent.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === "textarea" || tag === "input") return;

      const shortcuts = getShortcutConfig();

      if (matchShortcut(keyEvent, shortcuts.exitReader)) {
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        hideImage(keyEvent);
        return;
      }

      if (
        !isPrevPageKey(keyEvent, readerMode) &&
        !isNextPageKey(keyEvent, readerMode) &&
        keyEvent.keyCode !== 37 &&
        keyEvent.keyCode !== 39
      ) {
        return;
      }

      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      keyEvent.stopImmediatePropagation();
      await shiftImage(
        keyEvent.keyCode === 37 || isPrevPageKey(keyEvent, readerMode) ? -1 : 1
      );
    },
    [hideImage, shiftImage, readerMode]
  );

  const showImage = useCallback(
    async (event: any) => {
      event.preventDefault();
      const currentProps = propsRef.current;
      if (currentProps.isShow) {
        ["left", "right", "top", "bottom"].forEach((pos) =>
          currentProps.handleLeaveReader(pos)
        );
      }

      const { rendition } = currentProps;
      let href = rendition.getTargetHref(event);
      if (
        href &&
        (rendition.resolveChapter(href) ||
          href.indexOf("#") > -1 ||
          href.indexOf("../") === 0 ||
          href.indexOf("http") === 0 ||
          href.indexOf("mailto") === 0 ||
          href.indexOf("OEBPF") > -1 ||
          href.indexOf("kindle:") > -1 ||
          href.indexOf("footnote") > -1)
      ) {
        return;
      }
      if (
        event.target.tagName === "IMG" &&
        event.target.getAttribute("alt") &&
        ((event.target.getAttribute("class") || "").includes("footnote") ||
          (event.target.getAttribute("id") || "").includes("footnote"))
      ) {
        window.vex.dialog.alert(event.target.getAttribute("alt"));
        return;
      }
      // 掌阅版脚注图片：注释内容在 zy-footnote 属性里，已由脚注弹窗处理
      if (
        event.target.tagName === "IMG" &&
        (event.target.getAttribute("zy-footnote") || "").trim()
      ) {
        return;
      }
      if (event.target.tagName === "IMG" && event.target.src) {
        href = event.target.src;
      }
      if (
        event.target.tagName === "image" &&
        event.target.getAttribute("xlink:href")
      ) {
        href = event.target.getAttribute("xlink:href");
      }
      if (event.target.tagName === "IMG" && event.target.getAttribute("alt")) {
        setState((prev) => ({
          ...prev,
          imageName: event.target.getAttribute("alt"),
        }));
      }
      if (!href) return;

      const list = (await currentProps.rendition.getImageList?.()) || [];
      const images = list.length ? list : [href];
      setState((prev) => ({ ...prev, isShowImage: true }));
      showAt(findImageIndex(href, images), images);
      requestAnimationFrame(() => {
        previewRef.current?.focus({ preventScroll: true });
        window.focus();
      });
    },
    [showAt]
  );

  const showImageRef = useLatest(showImage);
  const handleKeyDownRef = useLatest(handleKeyDown);
  // kookit 复用同一 iframe document，"rendered" 每触发一次都会重新绑定
  // doc 事件，先移除再添加同一稳定引用，保证不会重复挂载
  const showImageHandler = useCallback(
    (event: any) => showImageRef.current(event),
    []
  );
  const handleKeyDownHandler = useCallback(
    (event: Event) => handleKeyDownRef.current(event),
    []
  );

  const bindDocEvents = useCallback(
    (bind: boolean) => {
      const method = bind ? "addEventListener" : "removeEventListener";
      getIframeDoc(currentBook).forEach((doc) => {
        if (!doc) return;
        if (bind) {
          doc.removeEventListener("click", showImageHandler);
          doc.removeEventListener("keydown", handleKeyDownHandler, true);
          doc.defaultView?.removeEventListener(
            "keydown",
            handleKeyDownHandler,
            true
          );
        }
        doc[method]("click", showImageHandler);
        doc[method]("keydown", handleKeyDownHandler, true);
        doc.defaultView?.[method]("keydown", handleKeyDownHandler, true);
      });
    },
    [handleKeyDown, showImage]
  );

  const onRendered = useCallback(() => bindDocEvents(true), [bindDocEvents]);

  useEffect(() => {
    bindDocEvents(true);
    props.rendition.on("rendered", onRendered);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      propsRef.current.rendition.off?.("rendered", onRendered);
      bindDocEvents(false);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [bindDocEvents, handleKeyDown, onRendered]);

  useEffect(() => {
    const strip = thumbnailStripRef.current;
    const active = strip?.children[state.currentIndex] as
      | HTMLElement
      | undefined;
    if (!strip || !active) return;
    strip.scrollTo({
      left: active.offsetLeft - (strip.clientWidth - active.clientWidth) / 2,
      behavior: "smooth",
    });
  }, [state.currentIndex, state.isShowImage]);

  const zoomImage = useCallback((step: number) => {
    const image: any = imageRef.current;
    const baseWidth = baseWidthRef.current;
    if (!image || !baseWidth) return;
    const currentWidth = image.offsetWidth || baseWidth;
    const nextWidth = Math.round(
      currentWidth * (step > 0 ? ZOOM_FACTOR : 1 / ZOOM_FACTOR)
    );
    const minWidth = Math.min(baseWidth, window.innerWidth / 10);
    if (step < 0 && nextWidth < minWidth) return;
    if (step > 0 && nextWidth > window.innerWidth * 2) return;
    const nextZoomIndex = stateRef.current.zoomIndex + step;
    setState((prev) => ({ ...prev, zoomIndex: nextZoomIndex }));
    image.style.width = `${nextWidth}px`;
  }, []);

  const handleZoomIn = () => zoomImage(1);

  const handleZoomOut = () => zoomImage(-1);

  const handleSave = async () => {
    const image: any = imageRef.current;
    if (!image?.src) return;
    const blob = await fetch(image.src).then((r) => r.blob());
    saveAs(
      blob,
      state.imageName ? state.imageName : `${new Date().toLocaleDateString()}`
    );
  };

  const handleCopy = async () => {
    const image: any = imageRef.current;
    if (!image?.src) return;
    const blob = await fetch(image.src).then((r) => r.blob());

    const img = new Image();
    img.src = URL.createObjectURL(blob);
    await new Promise((resolve) => {
      img.onload = resolve;
    });

    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    ctx?.drawImage(img, 0, 0);

    canvas.toBlob(async (pngBlob) => {
      if (pngBlob) {
        const data = [new ClipboardItem({ "image/png": pngBlob })];
        await (navigator.clipboard as any).write(data);
      }
    }, "image/png");

    URL.revokeObjectURL(img.src);
    toast.success(t("Image copied to clipboard"));
  };

  const handleClock = () => {
    const image: any = imageRef.current;
    if (!image) return;
    const nextRotateIndex = stateRef.current.rotateIndex + 1;
    setState((prev) => ({ ...prev, rotateIndex: nextRotateIndex }));
    image.style.transform = `rotate(${nextRotateIndex * 90}deg)`;
  };

  const handleCounterClock = () => {
    const image: any = imageRef.current;
    if (!image) return;
    const nextRotateIndex = stateRef.current.rotateIndex - 1;
    setState((prev) => ({ ...prev, rotateIndex: nextRotateIndex }));
    image.style.transform = `rotate(${nextRotateIndex * 90}deg)`;
  };

  useEffect(() => {
    const preview = previewRef.current;
    if (!preview) return;
    const zoomByWheel = throttle((deltaY: number) => {
      if (!stateRef.current.isShowImage) return;
      if (deltaY < 0) {
        zoomImage(1);
      } else if (deltaY > 0) {
        zoomImage(-1);
      }
    }, 60);
    let lastWheelNavAt = 0;
    const handleWheel = (event: WheelEvent) => {
      if (!stateRef.current.isShowImage) return;
      if (event.ctrlKey) {
        event.preventDefault();
        event.stopPropagation();
        zoomByWheel(event.deltaY);
        return;
      }
      if (event.deltaY === 0) return;
      const hasScrollbar =
        preview.scrollHeight > preview.clientHeight ||
        preview.scrollWidth > preview.clientWidth;
      if (hasScrollbar) return;
      event.preventDefault();
      event.stopPropagation();
      const now = Date.now();
      if (now - lastWheelNavAt < WHEEL_NAV_INTERVAL_MS) return;
      lastWheelNavAt = now;
      shiftImage(event.deltaY > 0 ? 1 : -1);
    };
    preview.addEventListener("wheel", handleWheel, { passive: false });
    return () => preview.removeEventListener("wheel", handleWheel);
  }, [zoomImage, shiftImage]);

  const { isShowImage, imageName } = state;
  return (
    <div
      className="image-preview"
      ref={previewRef}
      tabIndex={-1}
      style={isShowImage ? {} : { display: "none" }}
    >
      <div className="image-background" onClick={hideImage} />
      {isShowImage && (
        <>
          <div className="image-bottom-bar">
            <div className="image-thumbnails" ref={thumbnailStripRef}>
              {state.imageList.map((url, index) => (
                <img
                  key={index}
                  className={
                    index === state.currentIndex
                      ? "image-thumbnail image-thumbnail-active"
                      : "image-thumbnail"
                  }
                  src={url}
                  alt=""
                  loading="lazy"
                  onClick={(e) => {
                    e.stopPropagation();
                    showAt(index);
                  }}
                />
              ))}
            </div>
          </div>
        </>
      )}
      <div className="image-content">
        <img ref={imageRef} alt={imageName} className="image" />
      </div>
      <div className="image-operation-container">
        <div
          className="image-close"
          title={t("Close")}
          onClick={(e) => {
            e.stopPropagation();
            hideImage(e);
          }}
        >
          <span className="icon-close" />
        </div>
        <div
          className={
            state.isShowOperation
              ? "image-operation"
              : "image-operation image-operation-hide"
          }
        >
          <span
            className="icon-zoom-in zoom-in-icon"
            onClick={() => {
              handleZoomIn();
            }}
          ></span>
          <span
            className="icon-zoom-out zoom-out-icon"
            onClick={() => {
              handleZoomOut();
            }}
          ></span>
          <span
            className="icon-save save-icon"
            onClick={() => {
              handleSave();
            }}
          ></span>
          <span
            className="icon-copy-line save-icon"
            onClick={() => {
              handleCopy();
            }}
          ></span>
          <span
            className="icon-clockwise clockwise-icon"
            onClick={() => {
              handleClock();
            }}
          ></span>
          <span
            className="icon-counterclockwise counterclockwise-icon"
            onClick={() => {
              handleCounterClock();
            }}
          ></span>
          <span
            className="icon-dropdown image-operation-toggle"
            title={t("Collapse")}
            style={{ fontSize: "13px" }}
            onClick={(e) => {
              e.stopPropagation();
              setState((prev) => ({ ...prev, isShowOperation: false }));
            }}
          />
        </div>
      </div>
      <div
        className={
          state.isShowOperation
            ? "image-operation-trigger"
            : "image-operation-trigger image-operation-trigger-show"
        }
        title={t("Expand")}
        onClick={(e) => {
          e.stopPropagation();
          setState((prev) => ({ ...prev, isShowOperation: true }));
        }}
      >
        <span className="icon-dropdown image-operation-trigger-icon" />
      </div>
    </div>
  );
};

export default ImageViewer;
