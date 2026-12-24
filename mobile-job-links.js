document.addEventListener("click", event => {
  const link = event.target instanceof Element
    ? event.target.closest("#jobList a[href], a.job-title")
    : null;
  if (!link || !window.matchMedia("(max-width: 768px)").matches) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const mobileUrl = new URL(link.href);
  if (mobileUrl.hostname === "cafe.naver.com") {
    const articlePath = mobileUrl.pathname.match(/^\/f-e\/cafes\/(\d+)\/articles\/(\d+)\/?$/);
    mobileUrl.hostname = "m.cafe.naver.com";
    if (articlePath) mobileUrl.pathname = `/ca-fe/web/cafes/${articlePath[1]}/articles/${articlePath[2]}`;
  }
  window.location.assign(mobileUrl.href);
}, true);
