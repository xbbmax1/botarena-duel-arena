// Inline game/src/style.css, engine.js and app.js into game/index.html so the
// page plays when opened straight from disk (file://) in desktop Chrome —
// ES-module and stylesheet subresources are CORS-blocked on file://, an
// inline classic script is not. game/src/* stays the source of truth;
// re-run `node build.mjs` after editing it. test.mjs verifies the inline
// copy is in sync.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function inlineScript(engineJs, appJs) {
  const engine = engineJs.replace(/^export /gm, '');
  const app = appJs.replace(/^import \{[\s\S]*?\} from '\.\/engine\.js';\n/m, '');
  if (app === appJs) throw new Error('app.js import block not found');
  const body = engine + '\n' + app;
  if (body.includes('</script')) throw new Error('script body contains </script');
  return '<script>\n"use strict";\n(() => {\n' + body + '\n})();\n</script>';
}

export function buildIndex(html, css, engineJs, appJs) {
  // Replacer functions, not strings: the CSS/JS contain $ sequences that
  // String.replace would otherwise interpret as substitution patterns.
  const withCss = html.replace(
    /<!-- inline-css:start -->[\s\S]*?<!-- inline-css:end -->/,
    () => '<!-- inline-css:start -->\n<style>\n' + css + '\n</style>\n<!-- inline-css:end -->',
  );
  if (!/<!-- inline-css:start -->/.test(html)) throw new Error('inline-css markers not found');
  const out = withCss.replace(
    /<!-- inline-js:start -->[\s\S]*?<!-- inline-js:end -->/,
    () => '<!-- inline-js:start -->\n' + inlineScript(engineJs, appJs) + '\n<!-- inline-js:end -->',
  );
  if (!/<!-- inline-js:start -->/.test(withCss)) throw new Error('inline-js markers not found');
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const html = readFileSync('game/index.html', 'utf8');
  const css = readFileSync('game/src/style.css', 'utf8');
  const engine = readFileSync('game/src/engine.js', 'utf8');
  const app = readFileSync('game/src/app.js', 'utf8');
  writeFileSync('game/index.html', buildIndex(html, css, engine, app));
  console.log('game/index.html rebuilt with inline CSS/JS');
}
