// Shared by every page of the boardapp site.
//
// APP_URL is the address of the hosted boardapp that "Try it free" and "Sign in with GitHub" open.
// Change it in one place: the <meta name="boardapp-app-url"> tag of each page (self-hosters point it at their own copy).
(function () {
  const meta = document.querySelector('meta[name="boardapp-app-url"]');
  const APP_URL = (meta && meta.content ? meta.content : '').replace(/\/+$/, '');
  window.BOARDAPP_APP_URL = APP_URL;

  // Links that open the hosted app. Without an address they keep their fallback href (the "how to start" section).
  if (APP_URL) {
    for (const a of document.querySelectorAll('a[data-app]')) {
      a.href = a.dataset.app === 'signin' ? `${APP_URL}/api/auth/login?next=${encodeURIComponent('/spaces')}` : `${APP_URL}/`;
    }
  }

  // The header gets a hairline once the page scrolls.
  const top = document.querySelector('.top');
  if (top) {
    const onScroll = () => top.classList.toggle('scrolled', window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  // Reveal blocks as they enter the view (skipped when the person prefers less motion).
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.BOARDAPP_REDUCED_MOTION = reduce;
  if (!reduce && 'IntersectionObserver' in window) {
    document.documentElement.classList.add('js-motion');
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          e.target.classList.add('in');
          io.unobserve(e.target);
        }
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    for (const el of document.querySelectorAll('[data-reveal]')) io.observe(el);
  }
})();
