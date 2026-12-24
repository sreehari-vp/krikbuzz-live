export type Theme = "dark" | "light";
export function readTheme(): Theme {
  const saved = localStorage.getItem("krikbuzz-theme");
  return saved === "dark" ? "dark" : "light";
}
export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("krikbuzz-theme", theme);
}
