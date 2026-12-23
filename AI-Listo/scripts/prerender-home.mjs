// Responsive home snapshots use the actual React DOM and the same compiled CSS.
// Keep styling hooks without duplicate document IDs during the React handoff.
export const HOME_BREAKPOINT = 1024;
export const HOME_VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
};

// Called inside Chromium via page.evaluate. Do not close over Node variables.
export function captureSnapshot(variant) {
  const root = document.getElementById("root").cloneNode(true);
  root.querySelectorAll("script, noscript, iframe, object, embed, [data-prerender-skip]").forEach((n) => n.remove());
  if (variant) {
    const ids = new Map();
    root.querySelectorAll("[id]").forEach((node, index) => {
      const oldId = node.id || node.getAttribute("id");
      const newId = `cx-home-${variant}-${index}-${oldId}`;
      if (!ids.has(oldId)) ids.set(oldId, newId);
      node.setAttribute("data-prerender-id", oldId);
      node.setAttribute("id", newId);
    });
    // Keep SVG clip paths/gradients and local accessibility relationships valid.
    const idRefs = new Set(["for", "headers", "list", "form", "aria-labelledby", "aria-describedby", "aria-controls", "aria-owns", "aria-activedescendant", "aria-details", "aria-errormessage", "aria-flowto"]);
    root.querySelectorAll("*").forEach((node) => {
      for (const attr of Array.from(node.attributes)) {
        let value = attr.value;
        if (idRefs.has(attr.name)) {
          value = value.split(/\s+/).map((id) => ids.get(id) || id).join(" ");
        } else if ((attr.name === "href" || attr.name === "xlink:href") && node.namespaceURI === "http://www.w3.org/2000/svg" && value.startsWith("#")) {
          value = `#${ids.get(value.slice(1)) || value.slice(1)}`;
        } else if (value.includes("url(")) {
          value = value.replace(/url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g, (whole, quote, id) => ids.has(id) ? `url(${quote}#${ids.get(id)}${quote})` : whole);
        }
        if (value !== attr.value) node.setAttributeNS(attr.namespaceURI, attr.name, value);
      }
    });
  } else {
    // Preserve the legacy behavior on public pages outside the homepage.
    root.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
  }
  root.querySelectorAll("form").forEach((f) => f.setAttribute("onsubmit", "return false"));
  return {
    html: root.innerHTML,
    h1: root.querySelectorAll("h1").length,
    text: root.textContent.replace(/\s+/g, " ").trim().length,
  };
}

// Both variants are in the initial response; media queries ensure that only
// the same layout React selects at 1024px is visible, with no mobile splash.
// Visibility + opacity prevents any descendant from leaking through the copy.
const HOME_STYLE = `<style id="prerender-style">
html.has-home-prerender #root{position:fixed!important;inset:0!important;overflow:hidden!important;visibility:hidden!important;opacity:0!important;pointer-events:none!important}
#prerender-home-desktop{display:contents}
#prerender-home-mobile{display:none!important}
@media(max-width:${HOME_BREAKPOINT}px){#prerender-home-desktop{display:none!important}#prerender-home-mobile{display:contents!important}}
</style>`;

export function injectHomeDocument(doc, variants) {
  if (doc.includes('id="prerender"')) throw new Error("Homepage already prerendered; run build-seo first.");
  if (!doc.includes('<div id="root">') || !doc.includes("</head>")) {
    throw new Error("Homepage HTML is missing its React shell.");
  }
  for (const name of ["desktop", "mobile"]) {
    const snap = variants[name];
    if (!snap || snap.h1 !== 1 || snap.text < 200) throw new Error(`Invalid ${name} home snapshot.`);
    const selector = name === "desktop" ? 'data-prerender-id="cortexa-ai-crm-landing"' : 'class="mobile-landing"';
    if (!snap.html.includes(selector)) throw new Error(`Unexpected ${name} home layout.`);
  }
  const copy = `<div id="prerender"><!--cx-home:desktop--><div id="prerender-home-desktop">${variants.desktop.html}</div><!--cx-home:mobile--><div id="prerender-home-mobile">${variants.mobile.html}</div><!--cx-home:end--></div>`;
  return doc
    .replace(/<html lang="([^"]*)"/, '<html lang="$1" class="has-prerender has-home-prerender"')
    .replace("</head>", `  ${HOME_STYLE}\n</head>`)
    .replace('<div id="root">', () => `${copy}\n  <div id="root">`);
}
