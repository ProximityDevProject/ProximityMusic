const esbuild = require("esbuild");
esbuild.buildSync({
  entryPoints: [
    "src/main.ts",
    "src/preload.ts",
    "src/core.ts",
    "src/launch.ts",
  ],
  outdir: "dist",
  outExtension: { ".js": ".cjs" },
  bundle: true,
  external: ["electron", "original-fs", "7zip-bin"],
  platform: "node",
  target: "node22",
});
const fs = require("node:fs");
for (const part of ["latin", "cyrillic"])
  fs.copyFileSync(
    "node_modules/@fontsource-variable/manrope/files/manrope-" +
      part +
      "-wght-normal.woff2",
    "dist/" + part + ".woff2",
  );
fs.copyFileSync(
  "node_modules/@fontsource-variable/manrope/LICENSE",
  "dist/Manrope-LICENSE",
);
fs.copyFileSync("node_modules/asar/LICENSE.md", "dist/asar-LICENSE.md");
fs.copyFileSync(
  "node_modules/7zip-bin/LICENSE.txt",
  "dist/7zip-bin-LICENSE.txt",
);
fs.writeFileSync(
  "dist/7zip-notice.txt",
  "7-Zip © Igor Pavlov, LGPL. License and source: https://www.7-zip.org/license.txt and https://www.7-zip.org/download.html",
);
