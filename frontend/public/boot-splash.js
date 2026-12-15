// Runs before the app bundle. index.html pre-renders the public homepage for first paint;
// someone who was signed in on this browser would see it flash on every reload before their
// workspace loads. Swap it for the same loading screen the app shows while it checks the session.
(function () {
  try {
    if (localStorage.getItem('myboma_signed_in') !== '1') return;
    if (location.pathname !== '/') return;
    var root = document.getElementById('root');
    if (!root) return;
    root.innerHTML =
      '<div class="flex h-screen w-full flex-col items-center justify-center gap-5 bg-[#F7F7F9]" role="status" aria-label="Loading">' +
      '<img src="/bomalog.webp" alt="" class="h-14 w-14 rounded-2xl bg-white object-contain p-2 shadow-sm" />' +
      '<div class="h-5 w-5 animate-spin rounded-full border-2 border-zinc-200 border-t-[#5B21B6]"></div>' +
      '</div>';
  } catch (e) {
    /* storage unavailable: keep the homepage */
  }
})();
