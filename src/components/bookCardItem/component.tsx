import React from "react";
import "./bookCardItem.css";
import ActionDialog from "../dialogs/actionDialog";
import EmptyCover from "../emptyCover";
import BookCoverFrame from "../bookCoverFrame";
import { ConfigService } from "../../assets/lib/kookit-extra-browser.min";
import { useBookItem } from "../bookItem/useBookItem";
import { getFileNameWithoutExtension } from "../../utils/common";
import {
  clampMenuPosition,
  estimateMenuHeight,
  CONTEXT_MENU_WIDTH,
} from "../../utils/common";
import { useAppStore } from "../../store/useAppStore";

import BookModel from "../../models/Book";

export interface BookCardProps {
  book: BookModel;
  isSelected?: boolean;
  cardScale?: number;
  allBooksRef?: { current: BookModel[] };
  bookIndex?: number;
}

declare var window: any;

const BookCardItem: React.FC<BookCardProps> = (props) => {
  const isOpenActionDialog = useAppStore((s) => s.book.isOpenActionDialog);
  const currentBook = useAppStore((s) => s.book.currentBook);
  const isSelectBook = useAppStore((s) => s.manager.isSelectBook);
  const selectedBooks = useAppStore((s) => s.manager.selectedBooks);
  const refreshBookKey = useAppStore((s) => s.manager.refreshBookKey);
  const handleReadingBook = useAppStore((s) => s.handleReadingBook);
  const handleActionDialog = useAppStore((s) => s.handleActionDialog);
  const handleRefreshBookCover = useAppStore((s) => s.handleRefreshBookCover);
  const handleSelectBook = useAppStore((s) => s.handleSelectBook);
  const handleSelectedBooks = useAppStore((s) => s.handleSelectedBooks);
  const handleFetchBooks = useAppStore((s) => s.handleFetchBooks);
  const handleCollectionDialogBooks = useAppStore(
    (s) => s.handleCollectionDialogBooks
  );
  const handleAddCollectionDialog = useAppStore(
    (s) => s.handleAddCollectionDialog
  );
  const {
    left,
    setLeft,
    top,
    setTop,
    direction,
    setDirection,
    isHover,
    setIsHover,
    cover,
    isCoverExist,
    isBookOffline,
    isDropTarget,
    handleJump,
    handleSelectIconClick,
    handleBookDragStart,
    handleBookDropDragOver,
    handleBookDropDragEnter,
    handleBookDropDragLeave,
    handleBookBookDrop,
    getPercentage,
    isFavoriteBook,
    isTopBook,
  } = useBookItem({
    ...props,
    refreshBookKey,
    isSelectBook,
    selectedBooks,
    handleRefreshBookCover,
    handleReadingBook,
    handleSelectBook,
    handleSelectedBooks,
    handleFetchBooks,
    handleCollectionDialogBooks,
    handleAddCollectionDialog,
  });

  const handleMoreAction = (event: any) => {
    event.preventDefault();
    const e = event || window.event;
    let x = e.clientX;
    if (x > document.body.clientWidth - 300) {
      x = x - 190;
    } else {
      x = x - 10;
    }
    const y =
      document.body.clientHeight - e.clientY > 250
        ? e.clientY - 10
        : e.clientY - 220;
    const pos = clampMenuPosition(
      x,
      y,
      CONTEXT_MENU_WIDTH,
      estimateMenuHeight(10)
    );
    setLeft(pos.left);
    setTop(pos.top);
    handleActionDialog(true);
    handleReadingBook(props.book);
  };

  const percentage = getPercentage();
  const actionProps = { left, top };
  const dropHandlers = {
    onDragOver: handleBookDropDragOver,
    onDragEnter: handleBookDropDragEnter,
    onDragLeave: handleBookDropDragLeave,
    onDrop: handleBookBookDrop,
  };
  return (
    <>
      <div
        className={
          "book-list-item" + (isDropTarget ? " book-drop-target" : "")
        }
        draggable
        onDragStart={handleBookDragStart}
        onContextMenu={(event) => {
          handleMoreAction(event);
        }}
        {...dropHandlers}
      >
        <div
          className="book-item-cover"
          onClick={(event) => {
            handleJump(event);
          }}
          onMouseDown={(event) => {
            if (event.shiftKey) {
              event.preventDefault();
            }
          }}
          onMouseEnter={() => {
            setIsHover(true);
          }}
          onMouseLeave={() => {
            setIsHover(false);
          }}
          style={
            ConfigService.getReaderConfig("isDisableCrop") === "yes"
              ? {
                  height: `${168 * (props.cardScale ?? parseFloat(ConfigService.getReaderConfig("cardScale") || "1"))}px`,
                  alignItems: "flex-end",
                  background: "rgba(255, 255,255, 0)",
                  boxShadow: "0px 0px 5px rgba(0, 0, 0, 0)",
                }
              : {
                  height: `${150 * (props.cardScale ?? parseFloat(ConfigService.getReaderConfig("cardScale") || "1"))}px`,
                  alignItems: "center",
                  overflow: "hidden",
                }
          }
        >
          {!isCoverExist ||
          (props.book.format === "PDF" &&
            ConfigService.getReaderConfig("isDisablePDFCover") === "yes") ? (
            <div
              style={{
                width:
                  105 *
                  (props.cardScale ??
                    parseFloat(
                      ConfigService.getReaderConfig("cardScale") || "1"
                    )),
                height:
                  150 *
                  (props.cardScale ??
                    parseFloat(
                      ConfigService.getReaderConfig("cardScale") || "1"
                    )),
              }}
            >
              <EmptyCover
                {...{
                  format: props.book.format,
                  title:
                    ConfigService.getReaderConfig("isUseOriginalName") === "yes"
                      ? getFileNameWithoutExtension(
                          props.book.path,
                          props.book.name
                        )
                      : props.book.name,
                  author: props.book.author,
                  scale:
                    1 *
                    (props.cardScale ??
                      parseFloat(
                        ConfigService.getReaderConfig("cardScale") || "1"
                      )),
                }}
              />
            </div>
          ) : (
            <BookCoverFrame
              style={
                direction === "horizontal" ||
                ConfigService.getReaderConfig("isDisableCrop") === "yes"
                  ? { width: "100%" }
                  : { alignSelf: "stretch" }
              }
            >
              <img
                src={cover}
                alt=""
                draggable={false}
                className="book-item-image"
                style={
                  direction === "horizontal" ||
                  ConfigService.getReaderConfig("isDisableCrop") === "yes"
                    ? { width: "100%" }
                    : { height: "100%" }
                }
                onLoad={(res: any) => {
                  if (
                    res.target.naturalHeight / res.target.naturalWidth >
                    150 / 105
                  ) {
                    setDirection("horizontal");
                  } else {
                    setDirection("vertical");
                  }
                }}
              ></img>
            </BookCoverFrame>
          )}
        </div>
        {isSelectBook || isHover ? (
          <span
            className="icon-message book-selected-icon"
            onMouseEnter={() => {
              setIsHover(true);
            }}
            onClick={(event) => {
              handleSelectIconClick(event);
            }}
            style={
              props.isSelected
                ? { opacity: 1 }
                : {
                    color: "#eee",
                  }
            }
          ></span>
        ) : null}

        <p className="book-item-title">
          {!isBookOffline && (
            <span className="icon-cloud book-download-action"></span>
          )}
          {ConfigService.getReaderConfig("isUseOriginalName") === "yes"
            ? getFileNameWithoutExtension(props.book.path, props.book.name)
            : props.book.name}
        </p>
        <div className="reading-progress-icon">
          <div style={{ position: "relative", left: "4px" }}>
            {percentage && !isNaN(parseFloat(percentage))
              ? percentage === "0"
                ? "New"
                : percentage === "1"
                  ? "Done"
                  : (parseFloat(percentage) * 100).toFixed(2)
              : "0"}
            {percentage &&
              !isNaN(parseFloat(percentage)) &&
              percentage !== "0" &&
              percentage !== "1" && <span>%</span>}
          </div>
        </div>

        <span
          className="icon-more book-more-action"
          onClick={(event) => {
            handleMoreAction(event);
          }}
        ></span>
        {(isFavoriteBook() || isTopBook()) && (
          <span className="book-status-actions">
            {isFavoriteBook() && (
              <span className="icon-heart book-heart-action"></span>
            )}
            {isTopBook() && <span className="icon-pin book-top-action"></span>}
          </span>
        )}
      </div>

      {isOpenActionDialog && props.book.key === currentBook.key ? (
        <div className="action-dialog-parent">
          <ActionDialog {...(actionProps as any)} />
        </div>
      ) : null}
    </>
  );
};

export default React.memo(BookCardItem);
