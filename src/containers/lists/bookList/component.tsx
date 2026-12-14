import { useLatest } from "../../../utils/hooks/useLatest";
import { useTranslation } from "react-i18next";
import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import "./booklist.css";
import BookCardItem from "../../../components/bookCardItem";
import BookListItem from "../../../components/bookListItem";
import BookCoverItem from "../../../components/bookCoverItem";
import CollectionItem from "../../../components/collectionItem";
import BookModel from "../../../models/Book";
import {
  ConfigService,
  CollectionUtil,
} from "../../../assets/lib/kookit-extra-browser.min";
import { Navigate } from "react-router-dom";
import ViewMode from "../../../components/viewMode";
import SelectBook from "../../../components/selectBook";
import { Trans } from "react-i18next";
import Book from "../../../models/Book";
import { isElectron } from "react-device-detect";
import DatabaseService from "../../../utils/storage/databaseService";
import { throttle } from "../../../utils/common";
import { useAppStore } from "../../../store/useAppStore";
import {
  buildRowOffsets,
  getAveragePitch,
  getVisibleRowRange,
} from "./virtual";

export interface BookListState {
  favoriteBooks: number;
  isHideShelfBook: boolean;
  displayedBooksCount: number;
  isLoadingMore: boolean;
  fullBooksData: BookModel[];
  cardScale: number;
  readingStatusFilter: string;
}

const collectionUtil = new CollectionUtil(ConfigService);
declare var window: any;
let currentBookMode = "home";
// 可见区域上下各多渲染几行，避免快速滚动时出现空白
const BUFFER_ROWS = 2;
// 还没量到行距时用的估值
const ESTIMATED_ROW_PITCH = 200;
// 上下占位元素：clear 兼容 float 布局（card），flex-basis 兼容 flex 布局（cover）
const spacerStyle: React.CSSProperties = {
  width: "100%",
  flex: "0 0 100%",
  clear: "both",
  pointerEvents: "none",
};
// 列表项的根元素。右键菜单（.action-dialog-parent）会作为额外子节点插进来，
// 它不是一行，量行高时必须跳过
const ITEM_SELECTOR =
  ".book-list-item, .book-list-item-container, .book-list-cover-item";
function getBookCountPerPage() {
  const container = document.querySelector(
    ".book-list-container"
  ) as HTMLElement;
  if (!container) return 24; // fallback
  const containerWidth = container.clientWidth;
  const containerHeight = container.clientHeight;
  const bookWidth = 133;
  const bookHeight = 201;
  const columns = Math.max(1, Math.floor(containerWidth / bookWidth));
  const rows = Math.max(1, Math.floor(containerHeight / bookHeight)) + 2;
  return columns * rows;
}

const BookList = () => {
  const books = useAppStore((s) => s.manager.books);
  const mode = useAppStore((s) => s.sidebar.mode);
  const selectedBooks = useAppStore((s) => s.manager.selectedBooks);
  const shelfTitle = useAppStore((s) => s.sidebar.shelfTitle);
  const isCollapsed = useAppStore((s) => s.sidebar.isCollapsed);
  const searchResults = useAppStore((s) => s.manager.searchResults);
  const isSearch = useAppStore((s) => s.manager.isSearch);
  const isSelectBook = useAppStore((s) => s.manager.isSelectBook);
  const viewMode = useAppStore((s) => s.manager.viewMode);
  const handleFetchBooks = useAppStore((s) => s.handleFetchBooks);
  const handleLoadMore = useAppStore((s) => s.handleLoadMore);
  const { t } = useTranslation();
  const scrollContainer = useRef<HTMLUListElement | null>(null);
  const [state, setState] = useState<BookListState>(() => ({
    favoriteBooks: Object.keys(ConfigService.getAllListConfig("favoriteBooks"))
      .length,
    isHideShelfBook: ConfigService.getReaderConfig("isHideShelfBook") === "yes",
    displayedBooksCount: 24,
    isLoadingMore: false,
    fullBooksData: [],
    cardScale: parseFloat(ConfigService.getReaderConfig("cardScale") || "1"),
    readingStatusFilter: "",
  }));

  const stateRef = useLatest(state);
  // 列表代际：整表刷新时自增，在途的 load-more 结果据此丢弃，避免同一页被追加两次
  const loadTokenRef = useRef(0);

  // ── 窗口化渲染 ──────────────────────────────────────────
  // 只渲染可见行上下各 BUFFER_ROWS 行，其余用上下两个占位 div 撑高度。
  // 行高不写死：cover/card 卡片高度不一致（空封面、禁用裁剪、合集），
  // 每次渲染后按 DOM 里真实的换行位置量一遍行距。
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [columns, setColumns] = useState(0);
  const [firstRowTop, setFirstRowTop] = useState(0);
  const [rowPitches, setRowPitches] = useState<(number | undefined)[]>([]);
  // 本次渲染的起始行，量行高时用来换算绝对行号
  const windowStartRef = useRef(0);
  const syncScrollTop = useMemo(
    () => throttle((value: number) => setScrollTop(value), 32),
    []
  );

  const handleKeyFilter = (items: any[], arr: string[]) => {
    let itemArr: any[] = [];
    arr.forEach((item) => {
      items.forEach((subItem: any) => {
        if (subItem.key === item) {
          itemArr.push(subItem);
        }
      });
    });
    return itemArr;
  };

  const handleShelf = (items: any, shelfTitle: string) => {
    if (!shelfTitle) return items;
    let currentShelfTitle = shelfTitle;
    let currentShelfList = ConfigService.getMapConfig(
      currentShelfTitle,
      "shelfList"
    );
    let shelfItems = items.filter((item: { key: number }) => {
      return currentShelfList.indexOf(item.key) > -1;
    });
    return shelfItems;
  };

  //get the searched books according to the index
  const handleIndexFilter = (items: any, arr: number[]) => {
    let itemArr: any[] = [];
    arr.forEach((item) => {
      items[item] && itemArr.push(items[item]);
    });
    return itemArr;
  };

  const isCollectionInShelf = (
    collectionKey: string,
    memberKeys: string[]
  ): boolean => {
    if (
      ConfigService.getFromAllMapConfig(collectionKey, "shelfList").length > 0
    ) {
      return true;
    }
    return memberKeys.some((bookKey) => {
      return ConfigService.getFromAllMapConfig(bookKey, "shelfList").length > 0;
    });
  };

  const handleFilterShelfBook = (items: BookModel[]) => {
    return items.filter((item) => {
      if (collectionUtil.isCollection(item.key)) {
        let collection = collectionUtil.getCollection(item.key);
        if (!collection) return false;
        return !isCollectionInShelf(collection.key, collection.books);
      }
      return (
        ConfigService.getFromAllMapConfig(item.key, "shelfList").length === 0
      );
    });
  };

  const resolveCollectionItems = (items: any[]): any[] => {
    if (!items) return [];
    let result: any[] = [];
    let seen = new Set<string>();
    items.forEach((item) => {
      let key = item.key;
      if (!key) return;
      if (collectionUtil.isCollection(key)) {
        if (collectionUtil.isCollectionDeleted(key)) return;
        if (!seen.has(key)) {
          seen.add(key);
          result.push(item);
        }
        return;
      }
      let collection = collectionUtil.getActiveCollectionByBook(key);
      if (collection) {
        if (!seen.has(collection.key)) {
          seen.add(collection.key);
          result.push({ ...item, key: collection.key });
        }
        return;
      }
      if (!seen.has(key)) {
        seen.add(key);
        result.push(item);
      }
    });
    return result;
  };

  //合集不是书：统计总数时把合集展开为其成员书数量
  const getBookTotalCount = (items: any[]): number => {
    return items.reduce((total: number, item: any) => {
      if (collectionUtil.isCollection(item.key)) {
        const collection = collectionUtil.getCollection(item.key);
        return total + (collection ? collection.books.length : 0);
      }
      return total + 1;
    }, 0);
  };

  const filterBooksByReadingStatus = (
    books: Book[],
    status: string
  ): Book[] => {
    if (!status) return books;
    return books.filter((book) => {
      if (collectionUtil.isCollection(book.key)) {
        let collection = collectionUtil.getCollection(book.key);
        if (!collection) return false;
        return collectionUtil.getCollectionReadingStatus(collection) === status;
      }
      const record = ConfigService.getObjectConfig(
        book.key,
        "recordLocation",
        {}
      );
      const percentage: string =
        record && record.percentage ? record.percentage : "";
      if (status === "unread") {
        return !percentage || percentage === "0";
      } else if (status === "reading") {
        return percentage && percentage !== "0" && percentage !== "1";
      } else if (status === "finished") {
        return percentage === "1";
      }
      return true;
    });
  };

  const handleBooks = (
    isHideShelfBook = stateRef.current.isHideShelfBook,
    readingStatusFilter = stateRef.current.readingStatusFilter
  ) => {
    let bookMode = isSearch
      ? "search"
      : shelfTitle
        ? "shelf"
        : mode === "favorite"
          ? "favorite"
          : isHideShelfBook
            ? "hide"
            : "home";
    let filteredBooks =
      bookMode === "search"
        ? searchResults
        : bookMode === "shelf"
          ? handleShelf(books, shelfTitle)
          : bookMode === "favorite"
            ? handleKeyFilter(
                books,
                ConfigService.getAllListConfig("favoriteBooks")
              )
            : books;
    filteredBooks = resolveCollectionItems(filteredBooks);
    if (bookMode === "hide") {
      filteredBooks = handleFilterShelfBook(filteredBooks);
    }
    if (readingStatusFilter) {
      filteredBooks = filterBooksByReadingStatus(
        filteredBooks,
        readingStatusFilter
      );
    }
    const topBookKeys: string[] = ConfigService.getAllListConfig("topBooks");
    if (topBookKeys.length > 0) {
      const topSet = new Set(topBookKeys);
      const topBooks = [...topBookKeys]
        .map((key) => filteredBooks.find((b) => b.key === key))
        .filter(Boolean) as Book[];
      const restBooks = filteredBooks.filter((b) => !topSet.has(b.key));
      filteredBooks = [...topBooks, ...restBooks];
    }
    return {
      books: filteredBooks,
      bookMode,
    };
  };

  // 列表内容只跟这几个输入有关；收藏/置顶/书架/合集的改动都会触发
  // handleFetchBooks()（books 引用变化），所以用引用比较缓存是安全的
  const listData = useMemo(() => {
    if (!books) {
      return {
        filteredBooks: [] as Book[],
        bookMode: "home",
        totalBookCount: 0,
      };
    }
    const { books: filteredBooks, bookMode } = handleBooks(
      state.isHideShelfBook,
      state.readingStatusFilter
    );
    return {
      filteredBooks,
      bookMode,
      totalBookCount: getBookTotalCount(filteredBooks),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    books,
    searchResults,
    isSearch,
    mode,
    shelfTitle,
    state.isHideShelfBook,
    state.readingStatusFilter,
  ]);

  const displayedBooks = useMemo(() => {
    if (isSearch) {
      return listData.filteredBooks;
    }
    const filteredKeys = new Set(listData.filteredBooks.map((b) => b.key));
    return state.fullBooksData.filter((b) => filteredKeys.has(b.key));
  }, [isSearch, listData.filteredBooks, state.fullBooksData]);

  // shift 连选要在点击时读到最新的整组书，但引用必须稳定
  const allBooksRef = useRef<BookModel[]>([]);
  allBooksRef.current = displayedBooks;

  // 当前窗口：行偏移 -> 可见行 -> 要渲染的下标范围
  const totalRows = columns > 0 ? Math.ceil(displayedBooks.length / columns) : 0;
  const averagePitch = getAveragePitch(rowPitches, ESTIMATED_ROW_PITCH);
  const rowOffsets = useMemo(
    () => buildRowOffsets(totalRows, rowPitches, averagePitch, firstRowTop),
    [totalRows, rowPitches, averagePitch, firstRowTop]
  );
  const { startRow, endRow } = getVisibleRowRange(
    rowOffsets,
    scrollTop,
    viewportHeight,
    BUFFER_ROWS
  );
  // 还没量出列数时（首屏）整页渲染，量到之后自动切成窗口
  const startIndex = columns > 0 ? startRow * columns : 0;
  const endIndex =
    columns > 0
      ? Math.min(endRow * columns, displayedBooks.length)
      : displayedBooks.length;
  const topSpacerHeight = rowOffsets[startRow] - firstRowTop;
  const bottomSpacerHeight = rowOffsets[totalRows] - rowOffsets[endRow];
  windowStartRef.current = startRow;

  const loadFullBooksData = async (
    displayedBooksCount = stateRef.current.displayedBooksCount
  ) => {
    const loadToken = ++loadTokenRef.current;
    const { books } = handleBooks();
    const displayedBooks = books.slice(0, displayedBooksCount);

    const fullBooksData: Book[] = [];
    for (let i = 0; i < displayedBooks.length; i++) {
      const key = displayedBooks[i].key;
      if (collectionUtil.isCollection(key)) {
        const collection = collectionUtil.getCollection(key);
        if (collection) {
          fullBooksData.push(collectionUtil.getCollectionAsBook(collection));
        }
        continue;
      }
      const book = await DatabaseService.getRecord(key, "books");
      if (book) {
        fullBooksData.push(book);
      }
    }

    if (loadToken !== loadTokenRef.current) {
      // 期间又发生了整表刷新，这份数据已过期
      return;
    }
    setState((prevState) => ({ ...prevState, fullBooksData }));
  };

  const handleFinishReading = async () => {
    if (!scrollContainer.current) return;
    if (scrollContainer.current && scrollContainer.current.scrollTop > 100) {
      //ignore if the scroll is not at top
    } else {
      handleFetchBooks();
    }
  };

  const loadMoreBooks = () => {
    const { books } = handleBooks();
    const { displayedBooksCount } = stateRef.current;

    if (displayedBooksCount >= books.length) {
      return;
    }

    const loadToken = loadTokenRef.current;
    // 页长在入口取一次，保证切片起点和页长同源（窗口在 100ms 内变化时不至于错位）
    const pageSize = getBookCountPerPage();
    setState((prevState) => ({ ...prevState, isLoadingMore: true }));
    handleLoadMore(true);
    setTimeout(async () => {
      const newDisplayedBooksCount = Math.min(
        displayedBooksCount + pageSize,
        books.length
      );

      const newBooks = books.slice(displayedBooksCount, newDisplayedBooksCount);
      const newFullBooksData: Book[] = [];
      for (let i = 0; i < newBooks.length; i++) {
        const key = newBooks[i].key;
        if (collectionUtil.isCollection(key)) {
          const collection = collectionUtil.getCollection(key);
          if (collection) {
            newFullBooksData.push(
              collectionUtil.getCollectionAsBook(collection)
            );
          }
          continue;
        }
        const book = await DatabaseService.getRecord(key, "books");
        if (book) {
          newFullBooksData.push(book);
        }
      }

      if (loadToken !== loadTokenRef.current) {
        // 列表在这期间被整表刷新，这一页已过期；重置逻辑已把 isLoadingMore 置回 false
        return;
      }
      setState((prevState) => {
        const loadedKeys = new Set(prevState.fullBooksData.map((b) => b.key));
        return {
          ...prevState,
          displayedBooksCount: newDisplayedBooksCount,
          isLoadingMore: false,
          fullBooksData: [
            ...prevState.fullBooksData,
            ...newFullBooksData.filter((b) => !loadedKeys.has(b.key)),
          ],
        };
      });
    }, 100);
  };

  const handleScroll = () => {
    const scrollContainerCurrent = scrollContainer.current;
    if (!scrollContainerCurrent) return;
    syncScrollTop(scrollContainerCurrent.scrollTop);
    if (stateRef.current.isLoadingMore) return;

    const { scrollTop, scrollHeight, clientHeight } = scrollContainerCurrent;
    if (scrollTop + clientHeight >= scrollHeight - 300) {
      loadMoreBooks();
    }
  };

  const handleFinishReadingRef = useLatest(handleFinishReading);
  const handleScrollRef = useLatest(handleScroll);

  useEffect(() => {
    handleFetchBooks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const displayedBooksCount = getBookCountPerPage();
    setState((prevState) => ({
      ...prevState,
      displayedBooksCount,
    }));

    const resizeHandler = throttle(() => {
      //recount the book count per page when the window is resized
      handleFetchBooks();
    });
    window.addEventListener("resize", resizeHandler);

    const scrollContainerCurrent = scrollContainer.current;
    const scrollHandler = () => {
      handleScrollRef.current();
    };
    if (scrollContainerCurrent) {
      scrollContainerCurrent.addEventListener("scroll", scrollHandler);
    }

    const visibilityChangeHandler = async () => {
      if (document.visibilityState === "visible" && !isElectron) {
        await handleFinishReadingRef.current();
      }
    };
    document.addEventListener("visibilitychange", visibilityChangeHandler);

    const ipcRenderer = isElectron ? window.electronAPI : null;
    let readingFinishedHandler: ((config: any) => void) | null = null;
    if (isElectron) {
      readingFinishedHandler = async () => {
        handleFinishReadingRef.current();
      };
      ipcRenderer.on("reading-finished", readingFinishedHandler);
    }

    loadFullBooksData(displayedBooksCount);

    return () => {
      if (scrollContainerCurrent) {
        scrollContainerCurrent.removeEventListener("scroll", scrollHandler);
      }

      window.removeEventListener("resize", resizeHandler);

      document.removeEventListener("visibilitychange", visibilityChangeHandler);

      if (isElectron && readingFinishedHandler) {
        ipcRenderer.removeListener("reading-finished", readingFinishedHandler);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const prevPropsRef = useRef({
    books,
    searchResults,
    isSearch,
    mode,
    shelfTitle,
  });
  useEffect(() => {
    const prevProps = prevPropsRef.current;
    prevPropsRef.current = {
      books,
      searchResults,
      isSearch,
      mode,
      shelfTitle,
    };
    if (
      prevProps.books !== books ||
      prevProps.searchResults !== searchResults ||
      prevProps.isSearch !== isSearch ||
      prevProps.mode !== mode ||
      prevProps.shelfTitle !== shelfTitle
    ) {
      const nextDisplayedBooksCount = getBookCountPerPage();
      setState((prevState) => ({
        ...prevState,
        displayedBooksCount: nextDisplayedBooksCount,
        isLoadingMore: false,
      }));
      handleLoadMore(false);
      loadFullBooksData(nextDisplayedBooksCount);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [books, searchResults, isSearch, mode, shelfTitle]);

  const prevReadingStatusFilterRef = useRef(state.readingStatusFilter);
  useEffect(() => {
    const prevReadingStatusFilter = prevReadingStatusFilterRef.current;
    prevReadingStatusFilterRef.current = state.readingStatusFilter;
    if (prevReadingStatusFilter !== state.readingStatusFilter) {
      setState((prevState) => ({ ...prevState, isLoadingMore: false }));
      loadFullBooksData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.readingStatusFilter]);

  const handleCardScaleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const scale = parseFloat(e.target.value);
    setState((prevState) => ({ ...prevState, cardScale: scale }));
    ConfigService.setReaderConfig("cardScale", String(scale));
    // 卡片尺寸变了，已测行高作废
    setRowPitches([]);
  };

  // 量行高：按 DOM 里真实的换行分组，行距 = 下一行顶部 - 本行顶部。
  // 没有依赖数组，因为每次渲染后都要重新确认。
  useLayoutEffect(() => {
    const box = scrollContainer.current;
    if (!box) return;
    if (box.clientHeight !== viewportHeight) {
      setViewportHeight(box.clientHeight);
    }
    const rows: { top: number; count: number }[] = [];
    let firstItem: HTMLElement | null = null;
    for (const el of Array.from(box.children) as HTMLElement[]) {
      if (!el.matches(ITEM_SELECTOR)) continue;
      firstItem = firstItem || el;
      const last = rows[rows.length - 1];
      if (last && last.top === el.offsetTop) {
        last.count += 1;
      } else {
        rows.push({ top: el.offsetTop, count: 1 });
      }
    }
    if (!firstItem) return;

    const startRow = windowStartRef.current;
    // 窗口从整行开始，所以首行就是列数。只有一行时推不出来（数据末尾的半行，
    // 或刚切换视图模式），改用“容器宽度 / 卡片宽度”估算，下一帧会按真实换行校正
    const itemWidth = firstItem.offsetWidth || box.clientWidth;
    const nextColumns =
      rows.length > 1
        ? rows[0].count
        : Math.max(1, Math.floor(box.clientWidth / itemWidth));
    // 列数变了（窗口宽度变化）行号对应关系全变，已测行高作废
    const reset = nextColumns !== columns;
    const nextPitches = reset ? [] : rowPitches.slice();
    let changed = reset;
    for (let i = 0; i < rows.length - 1; i++) {
      const pitch = rows[i + 1].top - rows[i].top;
      if (pitch > 0 && nextPitches[startRow + i] !== pitch) {
        nextPitches[startRow + i] = pitch;
        changed = true;
      }
    }
    // 窗口从第 0 行开始时才能量到首行顶部（list 模式有 12px 上边距）
    const nextFirstRowTop = startRow === 0 ? rows[0].top : firstRowTop;
    if (changed || nextFirstRowTop !== firstRowTop) {
      setColumns(nextColumns);
      setFirstRowTop(nextFirstRowTop);
      setRowPitches(nextPitches);
    }
  });

  // 切换视图模式后卡片尺寸变了，已测行高作废
  useEffect(() => {
    setRowPitches([]);
  }, [viewMode]);

  const renderBookList = (
    books: Book[],
    bookMode: string,
    startIndex: number
  ) => {
    if (listData.filteredBooks.length === 0 && !isSearch) {
      return <Navigate to="/manager/empty" replace />;
    }
    if (bookMode !== currentBookMode) {
      currentBookMode = bookMode;
    }

    return books.map((item: BookModel, offsetIndex: number) => {
      const index = startIndex + offsetIndex;
      if (collectionUtil.isCollection(item.key)) {
        const collection = collectionUtil.getCollection(item.key);
        if (!collection) return null;
        const collectionProps = {
          collection,
          isSelected: selectedBooks.indexOf(item.key) > -1,
          allBooksRef,
          bookIndex: index,
        };
        return viewMode === "list" ? (
          <CollectionItem
            key={item.key}
            {...({ ...collectionProps, viewMode: "list" } as any)}
          />
        ) : viewMode === "card" ? (
          <CollectionItem
            key={item.key}
            {...({
              ...collectionProps,
              viewMode: "card",
              cardScale: state.cardScale,
            } as any)}
          />
        ) : (
          <CollectionItem
            key={item.key}
            {...({ ...collectionProps, viewMode: "cover" } as any)}
          />
        );
      }
      if (!item.format || item.format === "COLLECTION") {
        return null;
      }
      return viewMode === "list" ? (
        <BookListItem
          key={item.key}
          {...({
            book: item,
            isSelected: selectedBooks.indexOf(item.key) > -1,
            allBooksRef,
            bookIndex: index,
          } as any)}
        />
      ) : viewMode === "card" ? (
        <BookCardItem
          key={item.key}
          {...({
            book: item,
            cardScale: state.cardScale,
            isSelected: selectedBooks.indexOf(item.key) > -1,
            allBooksRef,
            bookIndex: index,
          } as any)}
        />
      ) : (
        <BookCoverItem
          key={item.key}
          {...({
            book: item,
            isSelected: selectedBooks.indexOf(item.key) > -1,
            allBooksRef,
            bookIndex: index,
          } as any)}
        />
      );
    });
  };

  if (!books) {
    return null;
  }
  if ((state.favoriteBooks === 0 && mode === "favorite") || !books[0]) {
    return <Navigate to="/manager/empty" replace />;
  }
  const totalBookCount = listData.totalBookCount;
  return (
    <>
      <div
        className="book-list-header"
        style={isCollapsed ? { width: "calc(100% - 70px)", left: "70px" } : {}}
      >
        <SelectBook />

        <div
          style={isSelectBook ? { display: "none" } : {}}
          className="book-list-header-right"
        >
          {viewMode === "card" && (
            <input
              type="range"
              min="0.6"
              max="2"
              step="0.05"
              value={state.cardScale}
              onChange={handleCardScaleChange}
              className="book-card-scale-slider"
              title="Adjust cover size"
            />
          )}
          <div className="book-list-total-page">
            <Trans i18nKey="Total books" count={totalBookCount}>
              {"Total " + totalBookCount + " books"}
            </Trans>
          </div>
          <select
            className="lang-setting-dropdown"
            value={state.readingStatusFilter}
            onChange={(e) => {
              const value = e.target.value;
              setState((prevState) => ({
                ...prevState,
                readingStatusFilter: value,
              }));
            }}
            style={{
              marginRight: "10px",
              width: "70px",
              borderWidth: "0px",
              backgroundColor: "transparent",
            }}
          >
            <option value="" className="lang-setting-option">
              {t("All")}
            </option>
            <option value="unread" className="lang-setting-option">
              {t("Unread")}
            </option>
            <option value="reading" className="lang-setting-option">
              {t("CurrentlyReading")}
            </option>
            <option value="finished" className="lang-setting-option">
              {t("Finished")}
            </option>
          </select>
          <ViewMode />
        </div>
      </div>
      <div
        className="book-list-container-parent"
        style={isCollapsed ? { width: "calc(100vw - 70px)", left: "70px" } : {}}
      >
        <div className="book-list-container">
          <ul
            className={
              "book-list-item-box" +
              (viewMode === "cover" ? " book-list-cover-box" : "")
            }
            ref={scrollContainer}
            style={{ "--card-scale": state.cardScale } as React.CSSProperties}
          >
            <div
              style={{ ...spacerStyle, height: topSpacerHeight }}
            />
            {renderBookList(
              displayedBooks.slice(startIndex, endIndex),
              listData.bookMode,
              startIndex
            )}
            <div
              style={{ ...spacerStyle, height: bottomSpacerHeight }}
            />
          </ul>
        </div>
      </div>
    </>
  );
};

export default BookList;
