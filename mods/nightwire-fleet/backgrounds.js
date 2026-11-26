import { layout, run } from "herdr";
export const backgrounds = [
  {name: "Pink aurora", file: "pink-aurora-v2"},
  {name: "Glass blocks", file: "glass-blocks-v2"},
];
function work(node) {
  if (node?.id === "work") return node;
  for (const child of node?.children ?? []) { const found = work(child); if (found) return found; }
}
function paint(option) {
  return option.paint ?? {image: `mods/nightwire-fleet/${option.file}.svg`, fit: "cover"};
}
export function backgroundIndex() {
  const current = work(layout())?.background;
  return backgrounds.findIndex(option => JSON.stringify(paint(option)) === JSON.stringify(current));
}
export function cycleBackground(delta) {
  const root = JSON.parse(JSON.stringify(layout()));
  const target = work(root);
  if (!target) return;
  const index = backgroundIndex();
  const next = index < 0 ? 0 : (index + delta + backgrounds.length) % backgrounds.length;
  target.background = paint(backgrounds[next]);
  run("layout.set", {layout: root});
}
