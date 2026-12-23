import { defineConfig } from "vite";

export default defineConfig({
  root: "client",
  envDir: "..",
  publicDir: "public",
  build: { outDir: "../dist", emptyOutDir: true, target: "es2022", chunkSizeWarningLimit: 1400 },
  worker: { format: "es" },
  // Named here so the first visit does not discover them one by one and reload the page.
  optimizeDeps: { entries: ["index.html", "src/**/*.{ts,tsx}"], include: ["preact", "preact/hooks", "preact/compat", "preact/jsx-dev-runtime", "preact/jsx-runtime", "@preact/signals", "@supabase/supabase-js", "lucide", "three", "three/examples/jsm/controls/TransformControls.js", "yjs", "y-prosemirror", "y-protocols/awareness", "prosemirror-commands", "prosemirror-keymap", "prosemirror-model", "prosemirror-state", "prosemirror-view", "@codemirror/autocomplete", "@codemirror/commands", "@codemirror/lang-python", "@codemirror/language", "@codemirror/lint", "@codemirror/state", "@codemirror/view", "@lezer/highlight", "blockly/core", "blockly/blocks", "blockly/msg/en", "blockly/python"] },
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  test: { root: ".", include: ["tests/unit/**/*.test.ts", "tests/server/**/*.test.ts", "tests/sql/**/*.test.ts"], testTimeout: 60000, hookTimeout: 60000 },
} as Parameters<typeof defineConfig>[0]);
