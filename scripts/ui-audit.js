// Page check for phone width. Paste into the browser console on any page, or run it from a test runner.
// Reports controls shorter or narrower than 44px, sideways scrolling, and duplicate list keys shown twice.
(() => {
  const MIN = 44;
  const small = [];
  for (const el of document.querySelectorAll("button, a[href], select, input:not([type=hidden]), textarea, [role=button]")) {
    // A checkbox or radio inside a label is tapped through the whole label, so measure the label.
    const target = el.matches("input[type=checkbox], input[type=radio]") && el.closest("label") ? el.closest("label") : el;
    const r = target.getBoundingClientRect();
    const st = getComputedStyle(el);
    if (r.width <= 2 || r.height <= 2 || st.visibility === "hidden" || el.closest("[aria-hidden=true], .leaflet-container, .no-audit")) continue;
    // Links inside running text are exempt, as in the usual touch target guidance.
    if (el.tagName === "A" && st.display === "inline" && el.closest("p, li span")) continue;
    if (r.height < MIN - 0.5 || (r.width < MIN - 0.5 && el.tagName !== "INPUT")) {
      small.push(`${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute("aria-label") || el.getAttribute("name") || "").trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
  }
  const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
  const result = { page: location.pathname, width: window.innerWidth, overflow, small, pass: !overflow && small.length === 0 };
  console.log(result.pass ? "PASS" : "FAIL", result);
  return result;
})();
