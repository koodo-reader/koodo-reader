// 阅读器顶栏设置弹窗内的原生 <select> 会弹出浏览器原生选项列表。列表是独立
// 的原生窗口，选项超出弹窗范围后鼠标移入选项，页面会收到由弹窗容器补发的
// mouseleave，导致弹窗在选择过程中被自动关闭。这里记录「原生下拉列表正在
// 交互」，期间忽略由 mouseleave 触发的关闭请求，选择完成后恢复自动关闭。

// change 事件与随后补发的 mouseleave 之间没有固定顺序，留一段缓冲再恢复
const CHANGE_BUFFER_TIME = 300;

let isInteracting = false;
let changeTimer: ReturnType<typeof setTimeout> | null = null;

export const resetNativeSelectGuard = () => {
  isInteracting = false;
  if (changeTimer) {
    clearTimeout(changeTimer);
    changeTimer = null;
  }
};

// 原生下拉列表交互期间，弹窗不跟随 mouseleave 自动关闭
export const shouldKeepSettingDialogOpen = () => isInteracting;

// 在阅读器挂载时绑定：按下 <select> 开启保护，选择完成或点击其他位置后解除
export const bindNativeSelectGuard = () => {
  const handleMouseDown = (event: MouseEvent) => {
    resetNativeSelectGuard();
    isInteracting = !!(event.target as HTMLElement | null)?.closest?.("select");
  };
  const handleChange = () => {
    if (changeTimer) clearTimeout(changeTimer);
    changeTimer = setTimeout(resetNativeSelectGuard, CHANGE_BUFFER_TIME);
  };
  document.addEventListener("mousedown", handleMouseDown, true);
  document.addEventListener("change", handleChange, true);
  return () => {
    document.removeEventListener("mousedown", handleMouseDown, true);
    document.removeEventListener("change", handleChange, true);
    resetNativeSelectGuard();
  };
};
