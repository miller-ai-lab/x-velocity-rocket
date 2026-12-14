const DEFAULTS = {
  enabled: true,
  rocketThreshold: 1000,
  fireThreshold: 10000,
  showBookmarks: true,
  showLeaderboard: true,
  hideAds: true
};

const els = {
  connBox: document.getElementById('connBox'),
  enabled: document.getElementById('enabled'),
  showBookmarks: document.getElementById('showBookmarks'),
  showLeaderboard: document.getElementById('showLeaderboard'),
  hideAds: document.getElementById('hideAds'),
  rocketThreshold: document.getElementById('rocketThreshold'),
  fireThreshold: document.getElementById('fireThreshold'),
  saveBtn: document.getElementById('saveBtn'),
  resetBtn: document.getElementById('resetBtn'),
  status: document.getElementById('status')
};

function showStatus(msg) {
  els.status.textContent = msg;
  setTimeout(() => {
    if (els.status.textContent === msg) els.status.textContent = '';
  }, 1800);
}

function hydrate(cfg) {
  els.enabled.checked = Boolean(cfg.enabled);
  els.showBookmarks.checked = Boolean(cfg.showBookmarks);
  els.showLeaderboard.checked = Boolean(cfg.showLeaderboard);
  els.hideAds.checked = Boolean(cfg.hideAds);
  els.rocketThreshold.value = cfg.rocketThreshold;
  els.fireThreshold.value = cfg.fireThreshold;
}

function persist(msg) {
  const rocket = Math.max(50, parseInt(els.rocketThreshold.value, 10) || DEFAULTS.rocketThreshold);
  const fire = Math.max(rocket + 100, parseInt(els.fireThreshold.value, 10) || DEFAULTS.fireThreshold);
  const payload = {
    enabled: els.enabled.checked,
    showBookmarks: els.showBookmarks.checked,
    showLeaderboard: els.showLeaderboard.checked,
    hideAds: els.hideAds.checked,
    rocketThreshold: rocket,
    fireThreshold: fire
  };
  chrome.storage.local.set(payload, () => showStatus(msg || '已实时生效'));
}

function renderNeedRefresh(tabId) {
  els.connBox.className = 'conn-box conn-warn';
  els.connBox.innerHTML = `
    <div>⚠️ 当前 X 页面是在装插件前打开的，脚本尚未注入。点下面按钮一键刷新即可出火箭：</div>
    <div class="conn-actions">
      <button class="conn-btn" id="reloadTabBtn">🔄 立即刷新当前 X 页面</button>
    </div>
  `;
  const btn = document.getElementById('reloadTabBtn');
  if (btn && tabId) {
    btn.addEventListener('click', () => {
      chrome.tabs.reload(tabId, { bypassCache: true });
      window.close();
    });
  }
}

function checkActiveTab() {
  if (!chrome.tabs || !chrome.tabs.query) return;
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs && tabs[0];
    if (!tab || !tab.id) return;
    chrome.tabs.sendMessage(tab.id, { type: 'XVR_GET_STATUS' }, (resp) => {
      if (chrome.runtime.lastError || !resp || !resp.ok) {
        renderNeedRefresh(tab.id);
        return;
      }
      if (resp.badges > 0) {
        els.connBox.className = 'conn-box conn-ok';
        els.connBox.innerHTML = `🟢 已生效 · 推文 ${resp.articles} 条 · <b>已出 ${resp.badges} 个火箭</b>（接口捕获 ${resp.apiCached} 条）`;
      } else {
        els.connBox.className = 'conn-box conn-warn';
        els.connBox.innerHTML = `
          <div>🟠 插件已连接（页面 ${resp.articles} 条推文 / 接口命中 ${resp.apiHits} 次 / 捕获 ${resp.apiCached} 条），暂未出火箭。</div>
          <div class="conn-actions">
            <button class="conn-btn" id="reloadTabBtn">🔄 强刷页面</button>
            <button class="conn-btn-ghost" id="copyDiagBtn">📋 复制诊断</button>
          </div>
        `;
        document.getElementById('reloadTabBtn')?.addEventListener('click', () => {
          chrome.tabs.reload(tab.id, { bypassCache: true });
          window.close();
        });
        document.getElementById('copyDiagBtn')?.addEventListener('click', () => {
          navigator.clipboard.writeText(JSON.stringify(resp)).then(() => showStatus('诊断信息已复制，直接发给我即可'));
        });
      }
    });
  });
}

chrome.storage.local.get(DEFAULTS, hydrate);
checkActiveTab();

['enabled', 'showBookmarks', 'showLeaderboard', 'hideAds'].forEach((k) => {
  els[k].addEventListener('change', () => persist('已更新并同步到 X 页面'));
});

els.saveBtn.addEventListener('click', () => persist('阈值已保存并实时生效'));
els.resetBtn.addEventListener('click', () => {
  hydrate(DEFAULTS);
  chrome.storage.local.set(DEFAULTS, () => showStatus('已恢复默认设置'));
});
