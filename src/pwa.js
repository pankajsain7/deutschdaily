(() => {
  const dialog = document.getElementById('app-install-dialog');
  if (typeof dialog?.showModal !== 'function') return;
  const canInstall = window.isSecureContext && window.location.protocol !== 'file:' && !!navigator.serviceWorker;

  const guide = document.getElementById('app-install-guide');
  const steps = document.getElementById('app-install-steps');
  const backupText = /** @type {HTMLTextAreaElement} */ (document.getElementById('app-backup-text'));
  const exportButton = /** @type {HTMLButtonElement} */ (document.getElementById('app-backup-export'));
  const importButton = /** @type {HTMLButtonElement} */ (document.getElementById('app-backup-import'));
  const backupFeedback = document.getElementById('app-backup-feedback');
  const standalone = window.matchMedia('(display-mode: standalone)');
  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/.test(navigator.userAgent);

  const appMode = () => standalone.matches || navigator.standalone === true;

  function updateInstallGuide() {
    guide.hidden = !canInstall || appMode();
    if (appleMobile) {
      steps.textContent = 'In Safari „Teilen“ und „Zu Home-Bildschirm hinzufügen“ wählen. Falls angezeigt, „Als Web-App öffnen“ aktivieren. Öffne die App einmal online, danach läuft sie auch offline.';
    } else if (android) {
      steps.textContent = 'Wähle im Chrome-Menü „App installieren“ oder „Zum Startbildschirm hinzufügen“. Öffne die App einmal online, danach läuft sie auch offline.';
    } else {
      steps.textContent = 'Wähle im Browsermenü „App installieren“. In Safari auf dem Mac findest du „Zum Dock hinzufügen“ im Menü „Ablage“.';
    }
  }

  function requestPersistentStorage() {
    void navigator.storage?.persist?.().catch(() => {});
  }

  window.addEventListener('appinstalled', requestPersistentStorage);
  standalone.addEventListener?.('change', () => {
    updateInstallGuide();
    if (appMode()) requestPersistentStorage();
  });

  function openOptions() {
    showBackupFeedback();
    dialog.showModal();
    if (canInstall && appleMobile && !appMode()) void lidSync.connect();
  }

  document.addEventListener('click', event => {
    if (event.target.closest?.('[data-app-options]')) openOptions();
  });

  function showBackupFeedback(message = '', warning = false) {
    backupFeedback.classList.toggle('lid-warning', warning);
    backupFeedback.textContent = message;
  }

  function setBackupBusy(busy) {
    backupText.readOnly = busy;
    exportButton.disabled = busy;
    importButton.disabled = busy;
  }

  exportButton.addEventListener('click', async () => {
    showBackupFeedback();
    let text;
    try {
      text = JSON.stringify({ exportedAt: new Date().toISOString(), lid: LiDStore.backup() });
    } catch {
      showBackupFeedback('Der Sicherungstext konnte nicht erstellt werden.', true);
      return;
    }

    if (navigator.clipboard?.writeText) {
      setBackupBusy(true);
      try {
        await navigator.clipboard.writeText(text);
        showBackupFeedback('Sicherung kopiert.');
        return;
      } catch {
        // The text field also supports copying where clipboard access is blocked.
      } finally {
        setBackupBusy(false);
      }
    }
    backupText.value = text;
    backupText.focus();
    backupText.select();
    showBackupFeedback('Kopiere den markierten Sicherungstext.');
  });

  importButton.addEventListener('click', async () => {
    showBackupFeedback();
    const text = backupText.value.trim();
    if (!text) {
      showBackupFeedback('Füge zuerst einen Sicherungstext ein.', true);
      return;
    }

    let lid;
    try {
      // Older DeutschDaily backups also contain vocabulary data; only the `lid` part belongs here.
      ({ lid } = JSON.parse(text) ?? {});
    } catch {
      showBackupFeedback('Der Sicherungstext ist unvollständig oder ungültig.', true);
      return;
    }

    setBackupBusy(true);
    try {
      let notice = '';
      if (!lid || !await LiDStore.importBackup(lid, message => { notice = message; })) {
        showBackupFeedback('Füge den Sicherungstext von „Leben in Deutschland“ ein.', true);
        return;
      }
      backupText.value = '';
      LiDView.refresh();
      showBackupFeedback(notice || 'Sicherung importiert.', Boolean(notice));
    } catch {
      showBackupFeedback('Der Lernstand konnte nicht gespeichert werden. Versuche es erneut.', true);
    } finally {
      setBackupBusy(false);
    }
  });

  updateInstallGuide();
  document.documentElement.classList.add('dd-pwa');
  if (!canInstall) return;
  if (appleMobile) lidSync.start();
  if (appMode()) requestPersistentStorage();
  // The worker precaches every question, image and script on install; that is all offline needs.
  void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
})();
