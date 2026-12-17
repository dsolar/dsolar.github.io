/* Player cards (dialog#card) on every hub: easy to close.
   - The phone's back button closes an open card instead of leaving the page (a history entry while it's open).
   - On a phone, pulling the card down from the top closes it.
   - Tapping the dimmed area around it closes it (each hub's own handler does this too).
   The close button stays pinned at the top while the card scrolls (assets/hub.css). */
(function () {
  var card = document.getElementById("card");
  if (!card || !card.showModal) return;
  var pushed = false;
  new MutationObserver(function () {
    if (card.open && !pushed) { try { history.pushState({ card: 1 }, ""); pushed = true; } catch (e) {} }
    if (!card.open && pushed) { pushed = false; if (history.state && history.state.card) history.back(); }
  }).observe(card, { attributes: true, attributeFilter: ["open"] });
  window.addEventListener("popstate", function () { if (card.open) { pushed = false; card.close(); } });
  card.addEventListener("click", function (e) { if (e.target === card) card.close(); });
  var y0 = null, top0 = 0;
  card.addEventListener("touchstart", function (e) { y0 = e.touches[0].clientY; top0 = card.scrollTop; }, { passive: true });
  card.addEventListener("touchend", function (e) {
    if (y0 == null) return;
    var dy = e.changedTouches[0].clientY - y0; y0 = null;
    if (top0 <= 0 && card.scrollTop <= 0 && dy > 90) card.close();
  }, { passive: true });
})();
