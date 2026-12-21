import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const temporaryDir = resolve(rootDir, ".article-reader-build");

await rm(temporaryDir, { recursive: true, force: true });
await mkdir(temporaryDir, { recursive: true });
for (const [entry, name, output] of [
  ["src/article-reader/index.ts", "ReadnoteAtlasArticleReader", "article-reader.js"],
  ["src/captions/index.js", "ReadnoteCaptions", "youtube-captions.js"],
]) {
  await build({
    configFile: false,
    root: rootDir,
    publicDir: false,
    build: {
      outDir: temporaryDir,
      emptyOutDir: true,
      minify: false,
      rollupOptions: {
        input: resolve(rootDir, entry),
        output: {
          format: "iife",
          name,
          entryFileNames: output,
          codeSplitting: false
        }
      }
    }
  });

  // Avoid committing whitespace-only lines in indented license banners.
  const code = await readFile(resolve(temporaryDir, output), "utf8");
  await writeFile(resolve(rootDir, output), code.replace(/^\t+$/gm, ""));
}
await rm(temporaryDir, { recursive: true, force: true });
