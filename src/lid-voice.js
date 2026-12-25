const LiDVoice = (() => {
  const limit = 200; // api/tts.js and Google Translate TTS
  /** @type {HTMLAudioElement | null} */
  let audio = null;
  let generation = 0;
  let timeout = 0;

  /** @param {string} prompt @returns {string[]} */
  function splitPrompt(prompt) {
    const parts = [];
    let rest = prompt.trim();
    while (rest.length > limit) {
      const start = rest.slice(0, limit + 1);
      const sentence = Math.max(...['. ', '? ', '! '].map(mark => start.lastIndexOf(mark))) + 1;
      const space = start.lastIndexOf(' ');
      const end = sentence || (space > 0 ? space : limit);
      parts.push(rest.slice(0, end));
      rest = rest.slice(end).trimStart();
    }
    if (rest) parts.push(rest);
    return parts;
  }

  /** @param {string} text */
  function source(text) {
    const { protocol, hostname } = window.location;
    // A file or local static server has no Vercel functions.
    if (protocol === 'file:' || ['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
      return `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(text)}&tl=de&client=tw-ob`;
    }
    return `/api/tts?text=${encodeURIComponent(text)}`;
  }

  function stop() {
    generation++;
    clearTimeout(timeout);
    if (!audio) return;
    audio.onended = audio.onerror = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }

  /** @param {string} prompt @param {(message: string) => void} onFailure */
  function play(prompt, onFailure) {
    stop();
    const run = generation;
    const parts = splitPrompt(prompt);

    function fail(error) {
      if (run !== generation) return;
      stop();
      onFailure(error?.name === 'NotAllowedError'
        ? 'Wiedergabe blockiert. Tippe erneut auf den Lautsprecher.'
        : 'Vorlesen nicht verfügbar. Prüfe deine Internetverbindung und tippe erneut auf den Lautsprecher.');
    }

    async function next() {
      if (run !== generation || !parts.length) return;
      try {
        // Reuse the element unlocked by the first tap on mobile browsers.
        audio ??= new Audio();
        audio.src = source(parts.shift());
        audio.onended = next;
        audio.onerror = fail;
        timeout = setTimeout(fail, 10000);
        await audio.play();
        if (run === generation) clearTimeout(timeout);
      } catch (error) {
        fail(error);
      }
    }
    void next();
  }

  return { play, stop, splitPrompt };
})();
