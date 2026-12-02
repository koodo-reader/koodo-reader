import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../store/useAppStore";
import {
  resetNativeSelectGuard,
  shouldKeepSettingDialogOpen,
} from "../../../utils/reader/dialogGuard";
import "./speechDialog.css";
import TextToSpeech from "../../textToSpeech";

const SpeechDialog = () => {
  const { t } = useTranslation();
  const plugins = useAppStore((s) => s.manager.plugins);
  const handleSpeechDialog = useAppStore((s) => s.handleSpeechDialog);
  const handleFetchPlugins = useAppStore((s) => s.handleFetchPlugins);
  useEffect(() => {
    handleFetchPlugins();
  }, []);

  return (
    <div
      className="sort-dialog-container speech-dialog-container"
      onMouseEnter={() => {
        resetNativeSelectGuard();
        handleSpeechDialog(true);
      }}
      onMouseLeave={() => {
        // 原生下拉列表打开时页面收不到鼠标事件，此时的 mouseleave 不代表用户要关闭弹窗
        if (shouldKeepSettingDialogOpen()) return;
        handleSpeechDialog(false);
      }}
      style={{
        width: "280px",
        overflowY: "auto",
        maxHeight: "calc(100vh - 80px)",
      }}
    >
      <div className="speech-dialog-header">
        <span className="speech-dialog-title">{t("Text to speech")}</span>
        <span
          className="icon-close speech-dialog-close"
          onClick={() => {
            handleSpeechDialog(false);
          }}
        ></span>
      </div>
      {plugins && <TextToSpeech />}
    </div>
  );
};

export default SpeechDialog;
