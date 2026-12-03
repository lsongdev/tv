const button = document.getElementById('install-app');
const dialog = document.getElementById('install-dialog');
let prompt;
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
if (button && !installed()) button.hidden = false;
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  prompt = event;
  if (button && !installed()) button.hidden = false;
});
window.addEventListener('appinstalled', () => { prompt = undefined; if (button) button.hidden = true; });
button?.addEventListener('click', async () => {
  if (prompt) {
    const event = prompt;
    prompt = undefined;
    try { await event.prompt(); await event.userChoice; } catch {}
    return;
  }
  document.getElementById('install-help').textContent = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    ? '在 Safari 中点击分享按钮，选择“添加到主屏幕”。'
    : '在 Chrome 或 Edge 的地址栏或菜单中选择安装应用；在 macOS Safari 中选择“文件 → 添加到程序坞”。如果已经安装，请从桌面或应用菜单打开。';
  dialog?.showModal();
});
if ('serviceWorker' in navigator && window.isSecureContext) {
  const manifest = document.querySelector('link[rel="manifest"]');
  if (manifest) navigator.serviceWorker.register(new URL('sw.js', manifest.href), { updateViaCache: 'none' }).catch(error => console.warn('PWA registration:', error.message));
}
