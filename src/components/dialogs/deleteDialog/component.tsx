import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useState } from "react";
import "./deleteDialog.css";
import "../addDialog/addDialog.css";
import { Trans } from "react-i18next";
import { useAppStore } from "../../../store/useAppStore";
import BookUtil from "../../../utils/file/bookUtil";
import toast from "react-hot-toast";
import CoverUtil from "../../../utils/file/coverUtil";
import DatabaseService from "../../../utils/storage/databaseService";
import {
  ConfigService,
  CollectionUtil,
} from "../../../assets/lib/kookit-extra-browser.min";
import { isElectron } from "react-device-detect";
import { removeCollectionToTrash } from "../../../utils/common";

const collectionUtil = new CollectionUtil(ConfigService);

export interface DeleteDialogProps {
  title?: string;
  name?: string;
  description?: string;
  confirmText?: string;
  successText?: string;
  handleClose?: () => void;
  handleConfirm?: () => void;
}

const DeleteDialog = (props: DeleteDialogProps) => {
  const isSearch = useAppStore((s) => s.manager.isSearch);
  const currentBook = useAppStore((s) => s.book.currentBook);
  const mode = useAppStore((s) => s.sidebar.mode);
  const shelfTitle = useAppStore((s) => s.sidebar.shelfTitle);
  const selectedBooks = useAppStore((s) => s.manager.selectedBooks);
  const isSelectBook = useAppStore((s) => s.manager.isSelectBook);
  const isDeleteAllBooksInTrash = useAppStore(
    (s) => s.book.isDeleteAllBooksInTrash
  );
  const handleFetchBooks = useAppStore((s) => s.handleFetchBooks);
  const handleSelectBook = useAppStore((s) => s.handleSelectBook);
  const handleDeleteDialog = useAppStore((s) => s.handleDeleteDialog);
  const handleFetchBookmarks = useAppStore((s) => s.handleFetchBookmarks);
  const handleSelectedBooks = useAppStore((s) => s.handleSelectedBooks);
  const handleFetchNotes = useAppStore((s) => s.handleFetchNotes);
  const handleSearch = useAppStore((s) => s.handleSearch);
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [isDeleteShelfBook, setIsDeleteShelfBook] = useState(
    ConfigService.getReaderConfig("isDeleteShelfBook") === "yes"
  );
  const [isDisableTrashBin, setIsDisableTrashBin] = useState(
    ConfigService.getReaderConfig("isDisableTrashBin") === "yes"
  );

  const isGeneric = Boolean(props.handleClose && props.handleConfirm);
  if (isGeneric) {
    const handleGenericCancel = () => props.handleClose?.();
    const handleGenericConfirm = () => {
      props.handleClose?.();
      props.handleConfirm?.();
      toast.success(t(props.successText || "Deletion successful"));
    };
    return (
      <div className="delete-dialog-container">
        <div className="delete-dialog-title">
          <Trans>{props.title}</Trans>
        </div>
        <div className="delete-dialog-book">
          <div className="delete-dialog-book-title">{props.name}</div>
        </div>
        <div className="delete-dialog-other-option">
          <Trans>{props.description}</Trans>
        </div>
        <div className="add-dialog-button-container">
          <div className="add-dialog-cancel" onClick={handleGenericCancel}>
            <Trans>Cancel</Trans>
          </div>
          <div className="add-dialog-confirm" onClick={handleGenericConfirm}>
            {props.confirmText ? (
              <Trans>{props.confirmText}</Trans>
            ) : (
              <Trans>Delete</Trans>
            )}
          </div>
        </div>
      </div>
    );
  }

  const handleCancel = () => {
    handleDeleteDialog(false);
  };

  const deleteKeyFromShelf = (key: string) => {
    ConfigService.deleteFromMapConfig(shelfTitle, key, "shelfList");
    if (collectionUtil.isCollection(key)) {
      let collection = collectionUtil.getCollection(key);
      if (collection) {
        collection.books.forEach((bookKey) => {
          ConfigService.deleteFromMapConfig(
            shelfTitle,
            bookKey,
            "shelfList"
          );
        });
      }
    }
  };

  const deleteBookFromShelf = () => {
    if (isSelectBook) {
      selectedBooks.forEach((item) => {
        deleteKeyFromShelf(item);
      });
      handleSelectedBooks([]);
      handleFetchBooks();
      handleSelectBook(!isSelectBook);
      handleDeleteDialog(false);
      toast.success(t("Deletion successful"), {
        id: "delete-books",
      });
      return;
    }
    deleteKeyFromShelf(currentBook.key);
    // 只改了 shelfList 配置，books 引用不变；不刷新的话列表缓存不会失效
    handleFetchBooks();
  };

  const deleteBook = (key: string, format: string) => {
    return new Promise<void>(async (resolve, reject) => {
      if (collectionUtil.isCollection(key)) {
        collectionUtil.dissolveCollection(key);
        resolve();
        return;
      }
      if (
        ConfigService.getReaderConfig("isDeleteOriginal") === "yes" &&
        isElectron
      ) {
        // 原始文件删除是尽力而为的操作，失败不能阻断后面的删除流程
        try {
          let fullBook = await DatabaseService.getRecord(key, "books");
          if (fullBook) {
            const fs = window.electronAPI.fs;
            let bookPath = fullBook.path;
            if (fs.existsSync(bookPath)) {
              fs.unlinkSync(bookPath);
            }
          }
        } catch (error) {
          console.error("delete original file error:", error);
        }
      }
      DatabaseService.deleteRecord(key, "books")
        .then(async () => {
          // 元数据先于文件清理：书籍记录已经删除，之后任何一步失败都会
          // 留下指向已不存在书籍的书架、收藏、最近阅读等残留
          ConfigService.deleteListConfig(key, "favoriteBooks");
          ConfigService.deleteListConfig(key, "deletedBooks");
          ConfigService.deleteFromAllMapConfig(key, "shelfList");
          ConfigService.deleteListConfig(key, "recentBooks");
          ConfigService.deleteObjectConfig(key, "recordLocation");
          ConfigService.deleteObjectConfig(key, "pdfCrop");
          ConfigService.deleteObjectConfig(key, "readingTime");
          collectionUtil.removeBooksFromAllCollections([key]);
          // 书籍文件、封面和缓存属于尽力而为的操作，失败只告警
          try {
            await BookUtil.deleteBook(key, format);
            await CoverUtil.deleteCover(key);
            await BookUtil.deleteBook("cache-" + key, "zip");
          } catch (error) {
            console.error("delete book file error:", error);
          }
          await DatabaseService.deleteRecordsByBookKey(key, "bookmarks");
          await DatabaseService.deleteRecordsByBookKey(key, "notes");
          resolve();
        })
        .catch((err) => {
          toast.error("Delete book error: " + err.message, {
            id: "delete-books",
          });
          console.error(err);
          reject(err);
        });
    });
  };

  const deleteAllBookInTrash = async () => {
    toast.loading(t("Deleting..."), {
      id: "delete-books",
    });
    let keyArr = ConfigService.getAllListConfig("deletedBooks");
    for (let i = 0; i < keyArr.length; i++) {
      const deletedBook = await DatabaseService.getRecord(
        keyArr[i],
        "books"
      );
      let format = deletedBook?.format?.toLowerCase();
      // 单本书失败不能中断整批，否则剩下的书会一直留在回收站和书架里
      try {
        await deleteBook(keyArr[i], format || "epub");
      } catch (error) {
        console.error("delete book error:", error);
      }
    }
    await handleFetchBooks();
    if (useAppStore.getState().manager.books.length === 0) {
      navigate("/manager/empty");
    }
    handleFetchBookmarks();
    handleFetchNotes();
  };

  const deleteBookInTrash = async (key: string) => {
    toast.loading(t("Deleting..."), {
      id: "delete-books",
    });
    const deletedBook = await DatabaseService.getRecord(key, "books");
    let format = deletedBook?.format?.toLowerCase();
    await deleteBook(key, format || "epub");
    await handleFetchBooks();
    if (useAppStore.getState().manager.books.length === 0) {
      navigate("/manager/empty");
    }
    handleFetchBookmarks();
    handleFetchNotes();
  };

  const deleteSelectedBook = () => {
    selectedBooks.forEach((item) => {
      if (collectionUtil.isCollection(item)) {
        removeCollectionToTrash(item);
        return;
      }
      ConfigService.setListConfig(item, "deletedBooks");
      ConfigService.deleteListConfig(item, "favoriteBooks");
    });
    collectionUtil.removeBooksFromAllCollections(
      selectedBooks.filter((item) => {
        return !collectionUtil.isCollection(item);
      })
    );
    handleSelectedBooks([]);
    handleFetchBooks();
    handleSelectBook(!isSelectBook);
  };

  const deleteCurrentBook = () => {
    if (collectionUtil.isCollection(currentBook.key)) {
      removeCollectionToTrash(currentBook.key);
      handleFetchBooks();
      return;
    }
    ConfigService.setListConfig(currentBook.key, "deletedBooks");
    ConfigService.deleteListConfig(currentBook.key, "favoriteBooks");
    collectionUtil.removeBooksFromAllCollections([currentBook.key]);
    handleFetchBooks();
  };

  const deleteBooks = () => {
    if (isSelectBook) {
      deleteSelectedBook();
    } else {
      deleteCurrentBook();
    }
  };

  const handleComfirm = async () => {
    if (
      mode === "shelf" &&
      !isDeleteShelfBook &&
      !isDisableTrashBin
    ) {
      deleteBookFromShelf();
    } else if (mode === "trash") {
      if (isDeleteAllBooksInTrash) {
        await deleteAllBookInTrash();
      } else {
        await deleteBookInTrash(currentBook.key);
      }
    } else if (isDisableTrashBin) {
      deleteBooks();
      await deleteAllBookInTrash();
    } else {
      deleteBooks();
    }
    if (isSearch) {
      handleSearch(false);
    }
    handleDeleteDialog(false);
    toast.success(t("Deletion successful"), {
      id: "delete-books",
    });
  };

  const isCollection = collectionUtil.isCollection(
    currentBook?.key || ""
  );
  return (
    <div className="delete-dialog-container">
      {mode === "shelf" && !isDeleteShelfBook ? (
        <div className="delete-dialog-title">
          <Trans>Delete from shelf</Trans>
        </div>
      ) : mode === "trash" && isDeleteAllBooksInTrash ? (
        <div className="delete-dialog-title">
          <Trans>Delete all books</Trans>
        </div>
      ) : mode === "trash" ? (
        <div className="delete-dialog-title">
          <Trans>Delete this book</Trans>
        </div>
      ) : isCollection ? (
        <div className="delete-dialog-title">
          <Trans>Delete collection</Trans>
        </div>
      ) : (
        <div className="delete-dialog-title">
          <Trans>Delete this book</Trans>
        </div>
      )}
      {mode === "trash" && isDeleteAllBooksInTrash ? null : (
        <div className="delete-dialog-book">
          <div className="delete-dialog-book-title">
            {isSelectBook ? (
              <Trans i18nKey="Total books" count={selectedBooks.length}>
                {"Total " + selectedBooks.length + " books"}
              </Trans>
            ) : (
              currentBook.name
            )}
          </div>
        </div>
      )}

      {mode === "shelf" && !isDeleteShelfBook ? (
        <div className="delete-dialog-other-option" style={{ top: "100px" }}>
          <Trans>This action won't delete the original book</Trans>
        </div>
      ) : mode === "trash" && isDeleteAllBooksInTrash ? (
        <div className="delete-dialog-other-option" style={{ top: "80px" }}>
          <Trans>
            This action will remove all the books in recycle bin,together with
            their notes, bookmarks and digests
          </Trans>
        </div>
      ) : mode === "trash" ? (
        <div className="delete-dialog-other-option" style={{ top: "100px" }}>
          {t(
            "This action will permanently delete this book, together with its notes, bookmarks and digests"
          )}
        </div>
      ) : isCollection ? (
        <div className="delete-dialog-other-option" style={{ top: "100px" }}>
          {isDisableTrashBin
            ? t(
                "This action will remove this collection, and permanently delete the books inside, together with their notes, bookmarks and digests"
              )
            : t(
                "This action will remove this collection, and the books inside will be moved to the recycle bin"
              )}
        </div>
      ) : isDisableTrashBin ? (
        <div className="delete-dialog-other-option" style={{ top: "100px" }}>
          <Trans>
            This action will permanently delete the selected books, together
            with their notes, bookmarks and digests
          </Trans>
        </div>
      ) : (
        <div className="delete-dialog-other-option" style={{ top: "100px" }}>
          <Trans>
            This action will move this book and its the notes, bookmarks and
            highlights of this book to the recycle bin
          </Trans>
        </div>
      )}
      <div className="add-dialog-button-container">
        <div
          className="add-dialog-cancel"
          onClick={() => {
            handleCancel();
          }}
        >
          <Trans>Cancel</Trans>
        </div>
        <div
          className="add-dialog-confirm"
          onClick={() => {
            handleComfirm();
          }}
        >
          <Trans>Delete</Trans>
        </div>
      </div>
    </div>
  );
};

export default DeleteDialog;
