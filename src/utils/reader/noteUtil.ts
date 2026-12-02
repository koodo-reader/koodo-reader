import Note, { type NoteType } from "../../models/Note";
import { isReadingRawPDF } from "../common";
import DatabaseService from "../storage/databaseService";
import {
  ConfigService,
  NoteSyncManager,
} from "../../assets/lib/kookit-extra-browser.min";
import { getIframeDoc } from "./docUtil";

export interface DigestParams {
  currentBook: any;
  htmlBook: any;
  chapterDocIndex: number;
  chapter: string;
  color: string;
  t: (key: string) => string;
  onNoteClick?: (event: Event) => void;
  onSuccess?: () => void;
}

export interface NoteParams extends DigestParams {
  notes: string;
  type: NoteType;
}

// 创建高亮和笔记的入口有多处（弹出菜单的高亮选项、颜色面板、选区自动动作、
// 词典弹窗），写库完成前弹窗还没关闭，重复点击会给同一段文字写入多条相同记录。
// 用单飞锁把并发请求合并成一条。
let isCreatingNote = false;

export async function createHighlight(params: DigestParams): Promise<void> {
  if (isCreatingNote) return;
  isCreatingNote = true;
  try {
    await createSelectionNote(params);
  } finally {
    isCreatingNote = false;
  }
}

export async function createNote(params: NoteParams): Promise<boolean> {
  if (isCreatingNote) return false;
  isCreatingNote = true;
  try {
    return await createSelectionNote(params, params.notes, params.type);
  } finally {
    isCreatingNote = false;
  }
}

async function createSelectionNote(
  params: DigestParams,
  notes: string = "",
  type: NoteType = "text"
): Promise<boolean> {
  const {
    currentBook,
    htmlBook,
    chapterDocIndex,
    chapter,
    color,
    onNoteClick,
    onSuccess,
  } = params;

  if (!htmlBook) return false;

  let bookKey = currentBook.key;
  let bookLocation = ConfigService.getObjectConfig(
    bookKey,
    "recordLocation",
    {}
  );
  let cfi = JSON.stringify(bookLocation);

  if (isReadingRawPDF(currentBook)) {
    let pdfLocation = htmlBook.rendition.getPositionByChapter(chapterDocIndex);
    cfi = JSON.stringify(pdfLocation);
  }

  let percentage = bookLocation.percentage ? bookLocation.percentage : "0";
  let docs = getIframeDoc(currentBook);
  let text = "";
  for (let i = 0; i < docs.length; i++) {
    let doc = docs[i];
    if (!doc) continue;
    text = doc.getSelection()?.toString() || "";
    if (text) break;
  }
  if (!text) return false;

  text = text.replace(/\s\s/g, "");
  text = text.replace(/\r/g, "");
  text = text.replace(/\n/g, "");
  text = text.replace(/\t/g, "");
  text = text.replace(/\f/g, "");

  let range = JSON.stringify(
    await htmlBook.rendition.getHighlightCoords(chapterDocIndex)
  );

  let highlight = new Note(
    bookKey,
    chapter,
    chapterDocIndex,
    text,
    cfi,
    range,
    notes,
    percentage,
    color,
    [],
    type
  );

  await DatabaseService.saveRecord(highlight, "notes");
  await htmlBook.rendition.createOneNote(highlight, onNoteClick ?? (() => {}));
  let noteSyncManager = new NoteSyncManager(
    DatabaseService,
    ConfigService,
    window.electronAPI?.fs,
    window.electronAPI?.path
  );
  noteSyncManager.syncNote(highlight, bookKey);
  onSuccess?.();
  return true;
}
