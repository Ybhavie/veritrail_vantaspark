// Prints the contrast ratio for every text and background pair the app uses.
// Reads the colour tokens from app/globals.css. Run with: npm run test:contrast
import { readFileSync } from "node:fs";

type RGBA = [number, number, number, number];

const css = readFileSync("app/globals.css", "utf8");
const tokens: Record<string, string> = {};
for (const m of css.matchAll(/--color-([a-z]+):\s*([^;]+);/g)) tokens[m[1]] = m[2].trim();
const accent = css.match(/\.bg-accent\s*{[^}]*linear-gradient\(90deg,\s*(#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/i);

function parse(c: string): RGBA {
  c = c.trim();
  if (tokens[c]) return parse(tokens[c]);
  const slash = c.match(/^([a-z]+)\/(\d+)$/);
  if (slash) {
    const [r, g, b] = parse(slash[1]);
    return [r, g, b, Number(slash[2]) / 100];
  }
  if (c === "white") return [255, 255, 255, 1];
  const hex = c.match(/^#([0-9a-f]{6})$/i);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1) as RGBA;
  const rgb = c.match(/^rgb\((\d+)\s+(\d+)\s+(\d+)(?:\s*\/\s*([\d.]+))?\)$/);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] ? Number(rgb[4]) : 1];
  throw new Error(`Unknown colour: ${c}`);
}

// See-through colours are mixed onto what sits under them.
function over(top: RGBA, under: RGBA): RGBA {
  const a = top[3];
  return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1) as RGBA;
}

function lum([r, g, b]: RGBA) {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function ratio(text: string, bg: string, page = "base") {
  const backdrop = parse(page);
  const b = over(parse(bg), backdrop);
  const t = over(parse(text), b);
  const [hi, lo] = [lum(t), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Pairs as they appear in the screens. large: 18px and up, or 14px bold and up.
const glass = "rgb(255 255 255 / 0.07)";
const pairs: { text: string; bg: string; where: string; large?: boolean }[] = [];
for (const bg of ["base", "navy", "violet", glass, "navy/70"]) {
  for (const text of ["white", "soft", "faint", "pink", "mint", "amber", "rose"]) {
    pairs.push({ text, bg, where: `${text} text on ${bg === glass ? "glass card" : bg}` });
  }
}
pairs.push(
  { text: "#ffc2dd", bg: "#8e1450", where: "rose chip" },
  { text: "#ffb3c0", bg: "rose/10", where: "error banner title" },
  { text: "navy", bg: "mint", where: "mint chip" },
  { text: "#0b2a1e", bg: "mint", where: "mint status pill" },
  { text: "white", bg: "alarm", where: "alarm chip with white text" },
  { text: "white", bg: "coral", where: "coral chip" },
  { text: "mint", bg: "mint/15", where: "mint soft pill" },
  { text: "amber", bg: "amber/10", where: "amber soft pill" },
  { text: "rose", bg: "rose/10", where: "rose soft box" },
  { text: "white", bg: "#c2185b", where: "dark pink chip" },
  { text: "base", bg: "amber", where: "amber chip" }
);
if (accent) {
  pairs.push({ text: "white", bg: accent[1], where: "button text on accent start" });
  pairs.push({ text: "white", bg: accent[2], where: "button text on accent end" });
}

let fails = 0;
for (const p of pairs) {
  const r = ratio(p.text, p.bg);
  const need = p.large ? 3 : 4.5;
  const ok = r >= need;
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${r.toFixed(2).padStart(5)}:1  ${p.where}`);
}
console.log(`${fails} pair${fails === 1 ? "" : "s"} below the limit.`);
if (fails) process.exitCode = 1;
