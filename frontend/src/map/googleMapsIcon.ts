const SVG_NS = "http://www.w3.org/2000/svg";

/** Google's map-pin colours, so the chip reads as a Google Maps link. */
const PIN_YELLOW = "#FBBC04";
const PIN_RED = "#EA4335";
const PIN_GREEN = "#34A853";
const PIN_BLUE = "#4285F4";

/** Teardrop centred in a 24px box. The bulb sits in the upper half; the tip is the point. */
const PIN_PATH =
  "M12 2.2c-3.7 0-6.7 2.9-6.7 6.6 0 4.9 6.7 12.7 6.7 12.7s6.7-7.8 6.7-12.7c0-3.7-3-6.6-6.7-6.6z";

let pinSeq = 0;

function svgEl(name: string, attrs: Record<string, string>): SVGElement {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

/** A small four-colour map pin. Decorative: the link's accessible name names Google Maps. */
export function googleMapsIcon(): SVGSVGElement {
  const clipId = `gmaps-pin-${++pinSeq}`;
  const svg = svgEl("svg", {
    viewBox: "0 0 24 24",
    width: "16",
    height: "16",
    "aria-hidden": "true",
    focusable: "false",
  }) as SVGSVGElement;
  const clip = svgEl("clipPath", { id: clipId });
  clip.append(svgEl("path", { d: PIN_PATH }));
  const defs = svgEl("defs", {});
  defs.append(clip);
  const pin = svgEl("g", { "clip-path": `url(#${clipId})` });
  pin.append(
    svgEl("rect", { x: "0", y: "0", width: "12", height: "8.9", fill: PIN_YELLOW }),
    svgEl("rect", { x: "12", y: "0", width: "12", height: "8.9", fill: PIN_RED }),
    svgEl("rect", { x: "0", y: "8.9", width: "12", height: "15.1", fill: PIN_GREEN }),
    svgEl("rect", { x: "12", y: "8.9", width: "12", height: "15.1", fill: PIN_BLUE }),
    svgEl("circle", { cx: "12", cy: "8.9", r: "2.6", fill: "#fff" }),
  );
  svg.append(defs, pin);
  return svg;
}
