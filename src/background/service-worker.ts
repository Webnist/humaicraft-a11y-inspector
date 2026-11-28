async function configureInterface() {
  if (import.meta.env.MODE === 'arc') {
    await chrome.action.setPopup({ popup: 'src/arc/launcher.html' });
    return;
  }
  if (chrome.sidePanel?.setPanelBehavior) {
    await chrome.action.setPopup({ popup: '' });
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    return;
  }

  // ArcなどSide Panel APIを実装していないChromiumブラウザでは、
  // 同じアクセシブルな画面を拡張ポップアップとして提供します。
  await chrome.action.setPopup({ popup: 'src/arc/launcher.html' });
}

void configureInterface().catch(() => {
  // UI設定の失敗でService Worker全体を停止させないようにします。
});

chrome.runtime.onInstalled.addListener(() => {
  void configureInterface();
});

chrome.runtime.onStartup.addListener(() => {
  void configureInterface();
});
