import { useLatest } from "../../../utils/hooks/useLatest";
import { useTranslation } from "react-i18next";
import React, { useEffect, useRef, useState } from "react";
import "./popupDict.css";
import {
  ConfigService,
  HighlightUtil,
  KookitConfig,
  WordSyncManager,
} from "../../../assets/lib/kookit-extra-browser.min";
import Parser from "html-react-parser";
import axios from "axios";
import DictHistory from "../../../models/DictHistory";
import { Trans } from "react-i18next";
import {
  getFullTranslationTarget,
  getOfficialDictLang,
  getWebsiteUrl,
  openExternalUrl,
  sanitizeUnsafeHtml,
} from "../../../utils/common";
import toast from "react-hot-toast";
import copy from "copy-text-to-clipboard";
import DatabaseService from "../../../utils/storage/databaseService";
import {
  getDictText,
  getDictionaryStream,
} from "../../../utils/request/reader";
import { chatStream } from "../../../utils/request/common";
import { marked } from "marked";
import { getIframeDoc } from "../../../utils/reader/docUtil";
import { createNote } from "../../../utils/reader/noteUtil";
import DictUtil from "../../../utils/file/dictUtil";
import { getBuiltinDictionary } from "../../../utils/plugins/rendererRegistry";
import type { PluginConfig } from "../../../utils/plugins/types";
import {
  executeCustomDictionary,
  isCustomRendererPlugin,
} from "../../../utils/plugins/customPlugin";
import { useAppStore } from "../../../store/useAppStore";

export interface PopupDictProps {
  isDockedRight: boolean;
  chapter: string;
  chapterDocIndex: number;
}

export interface PopupDictState {
  dictText: string;
  word: string;
  prototype: string;
  dictService: string;
  dictTarget: string;

  isAddNew: boolean;
  isLookingUp: boolean;

  aiAnswer: string;
  isAiWaiting: boolean;
  isAiStreaming: boolean;
}

const LOCAL_DICT_AGGREGATE = "local-dict-aggregate";

const isLocalDict = (plugin: { type: string; key: string }) =>
  plugin.type === "dictionary" && plugin.key.startsWith("dict-");

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const highlightUtil: any = new HighlightUtil(ConfigService);

const PopupDict = (props: PopupDictProps) => {
  const originalText = useAppStore((s) => s.reader.originalText);
  const originalSentence = useAppStore((s) => s.reader.originalSentence);
  const plugins = useAppStore((s) => s.manager.plugins);
  const isAuthed = useAppStore((s) => s.manager.isAuthed);
  const currentBook = useAppStore((s) => s.book.currentBook);
  const htmlBook = useAppStore((s) => s.reader.htmlBook);
  const highlight = useAppStore((s) => s.reader.highlight);
  const handleFetchNotes = useAppStore((s) => s.handleFetchNotes);
  const handleNoteKey = useAppStore((s) => s.handleNoteKey);
  const handleOpenMenu = useAppStore((s) => s.handleOpenMenu);
  const handleMenuMode = useAppStore((s) => s.handleMenuMode);
  const handleSetting = useAppStore((s) => s.handleSetting);
  const handleSettingMode = useAppStore((s) => s.handleSettingMode);
  const handlePluginSettingTab = useAppStore((s) => s.handlePluginSettingTab);
  const { t } = useTranslation();
  const [state, setState] = useState<PopupDictState>(() => ({
    dictText: t("Please wait"),
    word: "",
    prototype: "",
    dictService: ConfigService.getReaderConfig("dictService"),
    dictTarget: ConfigService.getReaderConfig("dictTarget") || "",
    isAddNew: false,
    isLookingUp: true,
    aiAnswer: "",
    isAiWaiting: false,
    isAiStreaming: false,
  }));

  // 与 class 组件的 this.state 语义保持一致：在异步回调中读取最新已提交状态
  const stateRef = useLatest(state);

  const updateState = (partial: Partial<PopupDictState>) => {
    stateRef.current = { ...stateRef.current, ...partial };
    setState(stateRef.current);
  };

  const aiTextAccumulator = useRef<string>("");
  const updateInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const dictTextBoxRef = useRef<HTMLDivElement>(null);
  // 写库是异步的，保存完成前重复点击会给同一个词写入多条相同的笔记
  const isSavingNoteRef = useRef(false);

  const startUpdateInterval = () => {
    if (updateInterval.current) {
      clearInterval(updateInterval.current);
    }
    updateInterval.current = setInterval(() => {
      if (aiTextAccumulator.current) {
        updateState({ aiAnswer: aiTextAccumulator.current });
      }
    }, 150);
  };

  const stopUpdateInterval = () => {
    if (updateInterval.current) {
      clearInterval(updateInterval.current);
      updateInterval.current = null;
    }
    if (aiTextAccumulator.current) {
      updateState({ aiAnswer: aiTextAccumulator.current });
    }
  };

  const handleRecordHistory = async (
    text: string,
    sentence: string,
    dictText: string = ""
  ) => {
    let bookKey = currentBook.key;
    let bookLocation = ConfigService.getObjectConfig(
      bookKey,
      "recordLocation",
      {}
    );
    let chapter = bookLocation.chapterTitle || "";
    let bookName = currentBook.name || "";
    let word = new DictHistory(bookKey, text, chapter, sentence);
    await DatabaseService.saveRecord(word, "words");
    let wordSyncManager = new WordSyncManager(ConfigService);
    wordSyncManager.syncWordToEudic(text, sentence);
    wordSyncManager.syncWordToAnki(text, sentence, bookName, chapter, dictText);
    wordSyncManager.syncWordToMaiMemo(text);
  };

  const handleDictionaryStream = async (
    text: string,
    isFullAnalysis: boolean
  ) => {
    try {
      aiTextAccumulator.current = "";
      updateState({ aiAnswer: "", isAiWaiting: true, isAiStreaming: true });
      startUpdateInterval();
      let res = await getDictionaryStream(
        text,
        "auto",
        getFullTranslationTarget(),
        originalSentence,
        isFullAnalysis,
        (result) => {
          if (result && result.text) {
            if (!aiTextAccumulator.current) {
              updateState({ isAiWaiting: false });
            }
            aiTextAccumulator.current += result.text;
          }
        }
      );
      stopUpdateInterval();
      aiTextAccumulator.current = "";
      if (res && res.done) {
        updateState({ isAiWaiting: false, isAiStreaming: false });
      }
    } catch (error) {
      stopUpdateInterval();
      aiTextAccumulator.current = "";
      updateState({ isAiWaiting: false, isAiStreaming: false });
      console.error(error);
    }
  };

  const handleDict = async (text: string): Promise<string> => {
    let dictText = "";
    let isFullAnalysis = true;
    try {
      if (
        ConfigService.getReaderConfig("dictService") === "custom-ai-dict-plugin"
      ) {
        updateState({ isAddNew: false });
        let plugin = plugins.find(
          (item) => item.key === "custom-ai-dict-plugin"
        );
        if (!plugin) return "";
        let targetLang =
          stateRef.current.dictTarget ||
          ConfigService.getReaderConfig("dictTarget") ||
          getFullTranslationTarget();
        let systemPrompt =
          ConfigService.getReaderConfig("aiDictPrompt") ||
          KookitConfig.DefaultPrompts.aiDict;
        systemPrompt = systemPrompt.replace("{word}", text);
        systemPrompt = systemPrompt.replace("{to}", targetLang);
        let config: any = plugin.config || {};
        aiTextAccumulator.current = "";
        updateState({ aiAnswer: "", isAiWaiting: true, isAiStreaming: true });
        startUpdateInterval();
        await chatStream(
          config.endpoint,
          config.providerId,
          config.apiKey,
          config.modelId,
          systemPrompt,
          [],
          (result) => {
            if (result && result.done) {
              return;
            }
            if (result && result.text) {
              if (!aiTextAccumulator.current) {
                updateState({ isAiWaiting: false });
              }
              aiTextAccumulator.current += result.text;
            }
          }
        );
        stopUpdateInterval();
        aiTextAccumulator.current = "";
        updateState({
          isAiWaiting: false,
          isAiStreaming: false,
          dictText: " ",
        });
        return "";
      } else if (
        ConfigService.getReaderConfig("dictService") === LOCAL_DICT_AGGREGATE
      ) {
        updateState({ isAddNew: false });
        const results = await Promise.all(
          plugins.filter(isLocalDict).map(async (plugin) => {
            const config: any = plugin.config || {};
            const dictId: string = config.dictId || "";
            if (!dictId) return null;
            const content = await DictUtil.lookupWord(dictId, text, {
              silent: true,
            });
            return content
              ? { name: t(plugin.displayName), content }
              : null;
          })
        );
        const sections = results.filter(
          (item): item is { name: string; content: string } => Boolean(item)
        );
        if (!sections.length) {
          toast.error(t("Word not found in dictionary"));
        }
        dictText = sections
          .map(
            (item) =>
              `<div class="dict-aggregate-section"><div class="dict-aggregate-title">${escapeHtml(
                item.name
              )}</div><div class="dict-aggregate-content">${item.content}</div></div>`
          )
          .join("");
      } else if (
        ConfigService.getReaderConfig("dictService") &&
        ConfigService.getReaderConfig("dictService")?.startsWith("dict-")
      ) {
        updateState({ isAddNew: false });
        const plugin = plugins.find(
          (item) => item.key === ConfigService.getReaderConfig("dictService")
        );
        if (!plugin) return "";
        const config: any = plugin.config || {};
        const dictId: string = config.dictId || "";
        if (!dictId) return "";
        dictText = await DictUtil.lookupWord(dictId, text);
      } else if (
        isAuthed &&
        ConfigService.getReaderConfig("isDisableAI") !== "yes" &&
        ConfigService.getReaderConfig("dictService") ===
          "official-ai-dict-plugin"
      ) {
        dictText = await getDictText(
          text,
          ConfigService.getReaderConfig("dictTarget") || "auto",
          getOfficialDictLang()
        );
        if (dictText) {
          isFullAnalysis = false;
        }
      } else if (
        ConfigService.getReaderConfig("dictService") &&
        ConfigService.getReaderConfig("dictService") !==
          "official-ai-dict-plugin"
      ) {
        let plugin = plugins.find(
          (item) => item.key === ConfigService.getReaderConfig("dictService")
        );
        if (!plugin) return "";
        const builtinDictionary = getBuiltinDictionary(plugin.key);
        const getPluginDictText = builtinDictionary
          ? builtinDictionary
          : isCustomRendererPlugin(plugin)
            ? executeCustomDictionary(plugin)
            : undefined;
        if (!getPluginDictText) return "";
        dictText = await getPluginDictText(
          text,
          "auto",
          stateRef.current.dictTarget || "en",
          axios,
          t,
          plugin.config as PluginConfig
        );
      }

      if (dictText.startsWith("https://")) {
        openExternalUrl(dictText, true, "dict");
        let docs = getIframeDoc(currentBook);
        for (let i = 0; i < docs.length; i++) {
          let doc = docs[i];
          if (!doc) continue;
          doc.getSelection()?.empty();
        }
        return "";
      } else {
        updateState({ dictText: dictText });
      }
      if (
        isAuthed &&
        ConfigService.getReaderConfig("isDisableAI") !== "yes" &&
        ConfigService.getReaderConfig("dictService") ===
          "official-ai-dict-plugin"
      ) {
        handleDictionaryStream(text, isFullAnalysis);
      }
      return dictText;
    } catch (error) {
      toast.error(
        t("Error happened") +
          ": " +
          (error instanceof Error ? error.message : String(error))
      );
      console.error(error);
      updateState({
        dictText: t("Error happened"),
        isAiStreaming: false,
      });
      return "";
    }
  };

  const handleLookUp = async (text: string) => {
    let originalText = text.replace(/(\r\n|\n|\r)/gm, "");
    updateState({ word: originalText });
    updateState({ prototype: originalText });
    if (ConfigService.getReaderConfig("isLemmatizeWord") === "yes") {
      originalText = originalText;
    }
    if (stateRef.current.dictService === LOCAL_DICT_AGGREGATE) {
      const localDictPlugins = plugins.filter(isLocalDict);
      if (localDictPlugins.length < 2) {
        const fallbackKey = localDictPlugins[0]?.key || "";
        updateState({ dictService: fallbackKey });
        ConfigService.setReaderConfig("dictService", fallbackKey);
      }
    }
    if (!stateRef.current.dictService) {
      let pluginList = plugins.filter(
        (item) =>
          item.type === "dictionary" && !item.key.startsWith("official-ai-")
      );
      if (pluginList.length > 0) {
        updateState({ dictService: pluginList[0].key });
        ConfigService.setReaderConfig("dictService", pluginList[0].key);
        await new Promise((resolve) => setTimeout(resolve, 100));
      } else if (isAuthed) {
        updateState({
          dictService: "official-ai-dict-plugin",
          isAddNew: false,
        });
        ConfigService.setReaderConfig("dictService", "official-ai-dict-plugin");
      } else {
        updateState({ isAddNew: true });
        return;
      }
    }
    updateState({ isLookingUp: true });
    let dictText = "";
    try {
      dictText = await handleDict(originalText);
    } finally {
      updateState({ isLookingUp: false });
    }
    handleRecordHistory(
      originalText,
      originalSentence || "",
      dictText || ""
    );
  };

  const handleLookUpRef = useLatest(handleLookUp);

  const handleNoteClick = (event: Event) => {
    handleNoteKey((event.target as any).dataset.key);
    handleMenuMode("note");
    handleOpenMenu(true);
  };

  const handleAddToNote = async () => {
    if (isSavingNoteRef.current) return;
    const current = stateRef.current;
    const word = current.word.trim();
    const htmlParts: string[] = [];
    if (word) {
      htmlParts.push(`<h1>${escapeHtml(word)}</h1>`);
    }
    if (current.dictText.trim()) {
      htmlParts.push(current.dictText);
    }
    const aiAnswer = current.aiAnswer.trim();
    if (aiAnswer) {
      htmlParts.push(
        `<h2>${escapeHtml(t("AI Encyclopedia"))}</h2>` +
          (marked.parse(aiAnswer) as string)
      );
    }
    const noteHtml = sanitizeUnsafeHtml(htmlParts.join("\n"));
    if (!noteHtml) return;
    isSavingNoteRef.current = true;
    try {
      const created = await createNote({
        currentBook,
        htmlBook,
        chapterDocIndex: props.chapterDocIndex,
        chapter: props.chapter,
        color:
          highlightUtil.formatHighlightValue(highlight) ||
          "background-#FEF3CD",
        t,
        notes: noteHtml,
        type: "html",
        onNoteClick: handleNoteClick,
        onSuccess: () => {
          handleFetchNotes();
          toast.success(t("Added successfully"));
        },
      });
      if (!created) {
        toast.error(t("Error happened"));
      }
    } catch (error) {
      console.error(error);
      toast.error(t("Error happened"));
    } finally {
      isSavingNoteRef.current = false;
    }
  };

  const handleCopyDict = () => {
    const word = stateRef.current.word.trim();
    const dictText = dictTextBoxRef.current?.innerText.trim() || "";
    const content = [word, dictText].filter(Boolean).join("\n\n");
    if (!content) return;
    copy(content);
    toast.success(t("Copying successful"));
  };

  // componentDidMount: 首次查词
  useEffect(() => {
    handleLookUpRef.current(originalText);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // UNSAFE_componentWillReceiveProps: originalText 变化时重新查词
  const prevOriginalTextRef = useRef(originalText);
  useEffect(() => {
    const prevOriginalText = prevOriginalTextRef.current;
    prevOriginalTextRef.current = originalText;
    if (originalText !== prevOriginalText) {
      handleLookUpRef.current(originalText);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originalText]);

  // 清理流式更新的定时器
  useEffect(() => {
    return () => {
      if (updateInterval.current) {
        clearInterval(updateInterval.current);
        updateInterval.current = null;
      }
    };
  }, []);

  // setState 回调的等价实现：词典内容渲染后重新加载音频并绑定链接
  const isInitialDictTextEffect = useRef(true);
  useEffect(() => {
    if (isInitialDictTextEffect.current) {
      isInitialDictTextEffect.current = false;
      return;
    }
    const audioPlayers = document.querySelectorAll("audio.audio-player");
    audioPlayers.forEach((item) => {
      (item as HTMLAudioElement).load();
    });
    let moreElement = document.querySelector(".dict-learn-more");
    if (moreElement) {
      moreElement.addEventListener("click", () => {
        openExternalUrl(window.learnMoreUrl || getWebsiteUrl());
      });
    }
  }, [state.dictText]);

  const handleChangeDictService = (dictService: string) => {
    if (dictService === "official-ai-dict-plugin" && !isAuthed) {
      toast(t("Please upgrade to Pro to use this feature"));
      handleSetting(true);
      handleSettingMode("account");
      return;
    }
    updateState({
      dictService: dictService,
      isAddNew: false,
    });
    ConfigService.setReaderConfig("dictService", dictService);
    updateState({
      dictTarget: "en",
    });
    ConfigService.setReaderConfig("dictTarget", "en");
    handleLookUpRef.current(stateRef.current.word);
  };

  const renderDictBox = () => {
    const localDictPlugins = plugins.filter(isLocalDict);
    const lastLocalDictKey = localDictPlugins[localDictPlugins.length - 1]?.key;
    const langList =
      (plugins.find((item) => item.key === state.dictService)
        ?.langList as any[]) || [];
    return (
      <div
        className="dict-container"
        style={
          props.isDockedRight
            ? {
                paddingLeft: 15,
                paddingRight: 15,
                height: "calc(100% - 30px)",
                width: "calc(100% - 30px)",
              }
            : { height: "calc(100% - 30px)" }
        }
      >
        <div className="dict-service-container" style={{ zIndex: 1 }}>
          <select
            className="dict-service-selector"
            style={{ margin: 0 }}
            value={state.dictService}
            onChange={(event: React.ChangeEvent<HTMLSelectElement>) => {
              if (event.target.value === "add-new") {
                handleOpenMenu(false);
                handleMenuMode("");
                handlePluginSettingTab("dictionary");
                handleSetting(true);
                handleSettingMode("plugins");
                return;
              }
              handleChangeDictService(event.target.value);
            }}
          >
            <option
              value={""}
              key={"select"}
              className="add-dialog-shelf-list-option"
            >
              {t("Please select")}
            </option>
            {plugins
              .filter((item) => item.type === "dictionary")
              .map((item) => {
                return (
                  <React.Fragment key={item.key}>
                    <option
                      value={item.key}
                      className="add-dialog-shelf-list-option"
                    >
                      {t(item.displayName)}
                      {item.key === "official-ai-dict-plugin" && (
                        <span style={{ fontSize: "13px", color: "#f16464" }}>
                          {" "}
                          (Pro)
                        </span>
                      )}
                    </option>
                    {item.key === lastLocalDictKey &&
                      localDictPlugins.length >= 2 && (
                        <option
                          value={LOCAL_DICT_AGGREGATE}
                          key={LOCAL_DICT_AGGREGATE}
                          className="add-dialog-shelf-list-option"
                        >
                          {t("Local aggregate dictionary")}
                        </option>
                      )}
                  </React.Fragment>
                );
              })}
            <option
              value={"add-new"}
              key={"add-new"}
              className="add-dialog-shelf-list-option"
            >
              {t("Add new plugin")}
            </option>
          </select>
        </div>

        {langList.length > 0 && (
          <div
            className="dict-service-container"
            style={
              props.isDockedRight
                ? { top: 65, right: 25, zIndex: 1 }
                : { right: 130, zIndex: 1 }
            }
          >
            <select
              className="dict-service-selector"
              style={{ margin: 0, width: "80px" }}
              value={state.dictTarget}
              onChange={(event: React.ChangeEvent<HTMLSelectElement>) => {
                updateState({
                  dictTarget: event.target.value || "en",
                });
                ConfigService.setReaderConfig("dictTarget", event.target.value);
                handleLookUpRef.current(stateRef.current.word);
              }}
            >
              {langList.map((item) => {
                return (
                  <option
                    value={item.code}
                    key={item.code}
                    className="add-dialog-shelf-list-option"
                    style={{ width: "80px" }}
                  >
                    {t(item["nativeLang"])}
                  </option>
                );
              })}
            </select>
          </div>
        )}
        <div
          className="dict-word"
          style={{
            maxWidth: props.isDockedRight ? "150px" : "250px",
          }}
        >
          {ConfigService.getReaderConfig("isLemmatizeWord") === "yes"
            ? state.prototype
            : state.word}
        </div>
        <div className="dict-original-word">
          <Trans>Prototype</Trans>
          <span>:</span>
          <span>{state.prototype}</span>
        </div>
        {state.isAddNew && (
          <div
            style={{
              marginTop: "50px",
              textAlign: "center",
              fontSize: "17px",
              color: "#2084e8",
            }}
          >
            <span
              style={{
                textDecoration: "underline",
                cursor: "pointer",
                textAlign: "center",
              }}
              onClick={() => {
                handleOpenMenu(false);
                handleMenuMode("");
                handlePluginSettingTab("dictionary");
                handleSetting(true);
                handleSettingMode("plugins");
                return;
              }}
            >
              <Trans>Add new plugin</Trans>
            </span>
          </div>
        )}
        {!state.isAddNew && (
          <div className="dict-text-box" ref={dictTextBoxRef}>
            {Parser(
              sanitizeUnsafeHtml(state.dictText + "<address></address>") ||
                " ",
              {
                replace: (_domNode) => {},
              }
            )}
            {(state.isAiWaiting || state.aiAnswer) && (
              <div className="dict-ai-answer-container">
                <div className="dict-ai-answer-title">
                  <span className="icon-idea dict-ai-answer-icon"></span>
                  <Trans>AI Encyclopedia</Trans>
                </div>
                {state.isAiWaiting && !state.aiAnswer ? (
                  <div className="dict-ai-answer-waiting">
                    <span className="icon-loading popup-assistant-loading"></span>
                    <span>{t("Thinking, please wait...")}</span>
                  </div>
                ) : (
                  <div className="dict-ai-answer-content">
                    {Parser(
                      sanitizeUnsafeHtml(
                        (marked.parse(state.aiAnswer) as string) +
                          "<address></address>"
                      ) || " ",
                      {
                        replace: (_domNode) => {},
                      }
                    )}
                  </div>
                )}
                {!state.isAiWaiting &&
                  !state.isAiStreaming &&
                  state.aiAnswer && (
                    <div className="popup-assist-disclaimer">
                      {t(
                        "AI-generated content is for reference only. Please verify carefully as it does not constitute professional advice."
                      )}
                    </div>
                  )}
              </div>
            )}
          </div>
        )}
        {!state.isAddNew && !state.isLookingUp && (
          <div className="dict-button-container">
            <span className="dict-action-button" onClick={handleCopyDict}>
              <Trans>Copy</Trans>
            </span>
            <span className="dict-action-button" onClick={handleAddToNote}>
              <Trans>Add to note</Trans>
            </span>
          </div>
        )}
      </div>
    );
  };
  return renderDictBox();
};
export default PopupDict;
