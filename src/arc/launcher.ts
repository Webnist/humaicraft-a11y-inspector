const button = document.getElementById('open-inspector') as HTMLButtonElement;
const status = document.getElementById('status') as HTMLParagraphElement;

async function openInspector() {
  button.disabled = true;
  status.textContent = '検査画面を開いています…';
  try {
    const [target] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!target?.id || !target.url) throw new Error('検査対象のタブを取得できません。');
    const inspectorUrl = new URL(chrome.runtime.getURL('src/sidepanel/index.html'));
    inspectorUrl.searchParams.set('targetTabId', String(target.id));
    await chrome.tabs.create({ url: inspectorUrl.href });
    window.close();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : String(error);
    button.disabled = false;
  }
}

button.addEventListener('click', () => void openInspector());
