// Logos for code blocks' language labels, from Simple Icons (free brand logos, CC0).
// Imported one by one, so only these few end up in the app.

import {
  siC,
  siCplusplus,
  siCss,
  siDart,
  siDocker,
  siDotnet,
  siElixir,
  siGit,
  siGnubash,
  siGo,
  siGraphql,
  siHaskell,
  siHtml5,
  siJavascript,
  siJson,
  siKotlin,
  siLua,
  siMarkdown,
  siNixos,
  siOpenjdk,
  siPerl,
  siPhp,
  siPrisma,
  siPython,
  siR,
  siReact,
  siRuby,
  siRust,
  siSass,
  siScala,
  siSvelte,
  siSwift,
  siTerraform,
  siToml,
  siTypescript,
  siVuedotjs,
  siYaml,
  siZig,
  type SimpleIcon,
} from "simple-icons";

const BY_LANG: Record<string, SimpleIcon> = {
  typescript: siTypescript,
  javascript: siJavascript,
  tsx: siReact,
  jsx: siReact,
  python: siPython,
  rust: siRust,
  go: siGo,
  shellscript: siGnubash,
  shellsession: siGnubash,
  json: siJson,
  jsonc: siJson,
  json5: siJson,
  html: siHtml5,
  css: siCss,
  scss: siSass,
  sass: siSass,
  swift: siSwift,
  kotlin: siKotlin,
  ruby: siRuby,
  php: siPhp,
  c: siC,
  cpp: siCplusplus,
  csharp: siDotnet,
  java: siOpenjdk,
  yaml: siYaml,
  markdown: siMarkdown,
  mdx: siMarkdown,
  docker: siDocker,
  dockerfile: siDocker,
  toml: siToml,
  dart: siDart,
  lua: siLua,
  svelte: siSvelte,
  vue: siVuedotjs,
  graphql: siGraphql,
  zig: siZig,
  elixir: siElixir,
  haskell: siHaskell,
  scala: siScala,
  r: siR,
  perl: siPerl,
  nix: siNixos,
  hcl: siTerraform,
  terraform: siTerraform,
  prisma: siPrisma,
  diff: siGit,
  "git-commit": siGit,
};

/** The logo for a grammar id, if there's one. */
export function languageIcon(lang: string | null): SimpleIcon | null {
  return (lang && BY_LANG[lang]) || null;
}

/** The logo's brand colour, unless it's too dark to see on the app's dark background. */
export function iconColor(icon: SimpleIcon): string | undefined {
  const n = parseInt(icon.hex, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance < 0.35 ? undefined : `#${icon.hex}`;
}
