/* global document, CSSTransition -- the callback runs in the page. */
// Colour, hover and selection changes ease over the shared motion tokens (static/css/base/motion.css), so a check that reads a
// computed colour right after changing the state or the theme waits for the running CSS transitions to finish first.
// Repeating animations are left alone; they never finish.
async function settleTransitions(page) {
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter(animation => animation instanceof CSSTransition)
    .map(animation => animation.finished.catch(() => undefined))));
}

module.exports = { settleTransitions };
