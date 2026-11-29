(() => {
  const root = document.documentElement;
  const storageKey = 'notch:theme';
  const night = 'night';
  const day = 'day';
  const colors = { day: '#edf8ff', night: '#171333' };
  const motion = matchMedia('(prefers-reduced-motion: reduce)');

  // Run before the stylesheets so a saved night theme never paints with the daytime colors.
  try {
    root.dataset.theme = localStorage.getItem(storageKey) === night ? night : day;
  } catch {
    root.dataset.theme = day;
  }

  const themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor) themeColor.content = colors[root.dataset.theme];

  const toggleArtwork = `
    <svg class="space-theme-sun" viewBox="0 0 30 30" aria-hidden="true" focusable="false">
      <circle cx="15" cy="15" r="6" fill="currentColor"/>
      <path d="M15 2.5v3m0 19v3M2.5 15h3m19 0h3M6.2 6.2l2.1 2.1m13.4 13.4 2.1 2.1M6.2 23.8l2.1-2.1M21.7 8.3l2.1-2.1"
        fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
    </svg>
    <svg class="space-theme-moon" viewBox="0 0 30 30" aria-hidden="true" focusable="false">
      <path d="M21.9 19.8A9.5 9.5 0 0 1 11 6.2a10.3 10.3 0 1 0 11 13.6Z" fill="currentColor"/>
      <path d="M22.5 4.5v7m-3.5-3.5h7m-.3 5.5V18m-2.2-2.2H28" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    </svg>`;
  const skyArtwork = `
    <div class="space-sky-day">
      <span class="space-cloud"></span><span class="space-cloud"></span>
      <span class="space-cloud"></span><span class="space-cloud"></span>
    </div>
    <div class="space-sky-night">
      <span class="space-planet space-planet-rings"></span>
      <span class="space-planet space-planet-lavender"></span>
      <span class="space-comet"></span>
    </div>`;
  const launchArtwork = `
    <div class="space-launch-flight">
      <span class="space-launch-trail"></span>
      <img class="space-launch-rocket" src="/foguete.webp" alt="" draggable="false">
      <img class="space-launch-pilot" src="/astronauta.webp" alt="" draggable="false">
      <img class="space-launch-guide" src="/mascote.webp" alt="" draggable="false">
      <span class="space-launch-spark">✦</span><span class="space-launch-spark">✦</span>
    </div>`;

  function initialize() {
    const toggle = document.querySelector('#theme-toggle');
    if (!toggle) return;
    toggle.classList.add('theme-toggle');
    toggle.innerHTML = toggleArtwork;

    const sky = document.createElement('div');
    sky.className = 'space-sky';
    sky.setAttribute('aria-hidden', 'true');
    sky.innerHTML = skyArtwork;
    document.body.prepend(sky);

    const launch = document.createElement('div');
    launch.className = 'space-launch';
    launch.setAttribute('aria-hidden', 'true');
    launch.hidden = true;
    launch.innerHTML = launchArtwork;
    document.body.append(launch);

    let finishLaunch;
    function cleanLaunch() {
      clearTimeout(finishLaunch);
      launch.classList.remove('space-launch-running');
      launch.hidden = true;
    }

    function switchTheme(value) {
      root.dataset.theme = value;
      toggle.setAttribute('aria-label', 'Tema noturno');
      toggle.setAttribute('aria-pressed', String(value === night));
      toggle.title = value === night ? 'Mudar para o modo Sol' : 'Mudar para o modo Lua';
      if (themeColor) themeColor.content = colors[value];
    }

    function liftOff() {
      cleanLaunch();
      if (motion.matches) return;
      launch.hidden = false;
      // Flush the cleared animation state so fast repeat clicks can relaunch.
      launch.getBoundingClientRect();
      launch.classList.add('space-launch-running');
      finishLaunch = setTimeout(cleanLaunch, 1450);
    }

    switchTheme(root.dataset.theme);
    toggle.addEventListener('click', () => {
      const value = root.dataset.theme === night ? day : night;
      switchTheme(value);
      try {
        localStorage.setItem(storageKey, value);
      } catch {
        // The switch still works when browser settings disallow local storage.
      }
      liftOff();
    });
    motion.addEventListener('change', event => {
      if (event.matches) cleanLaunch();
    });
    addEventListener('storage', event => {
      if (event.key === storageKey) switchTheme(event.newValue === night ? night : day);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
  } else {
    initialize();
  }
})();
