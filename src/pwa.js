(() => {
  const dialog = document.getElementById('app-install-dialog');
  if (typeof dialog?.showModal !== 'function') return;
  const canInstall = window.isSecureContext && window.location.protocol !== 'file:' && !!navigator.serviceWorker;

  const guide = document.getElementById('app-install-guide');
  const steps = document.getElementById('app-install-steps');
  const fileInput = document.getElementById('app-backup-file');
  const backupError = document.getElementById('app-backup-error');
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
    showBackupError('');
    dialog.showModal();
    if (canInstall && appleMobile && !appMode()) void lidSync.connect();
  }

  document.addEventListener('click', event => {
    if (event.target.closest?.('[data-app-options]')) openOptions();
  });

  const showBackupError = message => {
    backupError.textContent = message;
    backupError.hidden = !message;
  };

  document.getElementById('app-backup-export').addEventListener('click', () => {
    showBackupError('');
    try {
      const json = JSON.stringify({ exportedAt: new Date().toISOString(), lid: LiDStore.backup() }, null, 2);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      link.download = `leben-in-deutschland-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
    } catch {
      showBackupError('Die Sicherungsdatei konnte nicht erstellt werden.');
    }
  });
  document.getElementById('app-backup-import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const [file] = fileInput.files;
    if (!file) return;
    showBackupError('');
    try {
      // Older DeutschDaily backups also contain vocabulary data; only the `lid` part belongs here.
      const { lid } = JSON.parse(await file.text()) ?? {};
      if (!lid || !await LiDStore.importBackup(lid, showBackupError)) {
        showBackupError('Wähle eine Sicherungsdatei von „Leben in Deutschland“.');
        return;
      }
      LiDView.refresh();
      if (backupError.hidden) dialog.close();
    } catch {
      showBackupError('Die Sicherungsdatei konnte nicht gelesen oder gespeichert werden.');
    } finally {
      fileInput.value = '';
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
