import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const MAX_PERMAWEB_FREE_BYTES = 90_000; // Strictly below the 95 KB / 100 KB ArDrive Turbo free limit
const PART_SLICE_CHARS = 55_000;

/**
 * Splits any emitted JS chunk whose minified output still exceeds MAX_PERMAWEB_FREE_BYTES
 * into < 70 KB ES module part files while:
 * 1) Stripping any residual `__VITE_PRELOAD__` placeholders (`void 0`),
 * 2) Resolving all dynamic `import(...)` calls via `new URL(u, __base).href` in the outer ES module
 *    scope (never relative to eval/document root),
 * 3) Preserving the exact filename, imports, and export bindings of the parent chunk.
 */
function arweavePermawebChunkLimitPlugin() {
  return {
    name: 'arweave-permaweb-chunk-limit',
    enforce: 'post',
    generateBundle(_options, bundle) {
      // Pass 1: sanitize any residual __VITE_PRELOAD__ placeholder across all chunks
      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk' && typeof item.code === 'string') {
          if (item.code.includes('__VITE_PRELOAD__')) {
            item.code = item.code.replace(/\b__VITE_PRELOAD__\b/g, 'void 0');
          }
          if (Buffer.byteLength(item.code, 'utf8') <= MAX_PERMAWEB_FREE_BYTES) {
            if (/\bimport\s*\(/.test(item.code) || item.code.includes('import.meta.url')) {
              const rewritten = item.code
                .replace(/\bimport\.meta\.url\b/g, '(globalThis.__MC_BASE_URL__||import.meta.url)')
                .replace(/\bimport\s*\(/g, 'globalThis.__mc_dyn_import__(');
              if (Buffer.byteLength(rewritten, 'utf8') <= MAX_PERMAWEB_FREE_BYTES) {
                item.code = rewritten;
              }
            }
          }
        }
      }

      // Pass 2: split any chunk > MAX_PERMAWEB_FREE_BYTES into <= 65 KB part modules
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type !== 'chunk' || typeof item.code !== 'string') continue;
        if (Buffer.byteLength(item.code, 'utf8') <= MAX_PERMAWEB_FREE_BYTES) continue;

        const code = item.code;
        const importRegex =
          /import\s*(?:[A-Za-z0-9_$]+\s*,\s*)?(?:\{[^}]*\}|\*\s*as\s+[A-Za-z0-9_$]+|[A-Za-z0-9_$]+)?\s*from\s*"\.\/[^"]+\.js";?|import\s*"\.\/[^"]+\.js";?/g;

        const importStatements = [];
        const importedVars = [];

        const bodyWithoutImports = code.replace(importRegex, (match) => {
          importStatements.push(match.endsWith(';') ? match : `${match};`);
          const clause = match
            .replace(/from\s*"[^"]+";?$/, '')
            .replace(/^import\s*/, '')
            .trim();
          if (clause && !clause.startsWith('"')) {
            const braceMatch = clause.match(/\{([^}]*)\}/);
            if (braceMatch) {
              for (const part of braceMatch[1].split(',')) {
                const trimmed = part.trim();
                if (!trimmed) continue;
                const aliasParts = trimmed.split(/\s+as\s+/);
                importedVars.push((aliasParts[1] || aliasParts[0]).trim());
              }
            }
            const beforeBrace = clause
              .replace(/\{[^}]*\}/, '')
              .replace(/,/g, '')
              .trim();
            if (beforeBrace) {
              const starMatch = beforeBrace.match(/\*\s*as\s+([A-Za-z0-9_$]+)/);
              if (starMatch) importedVars.push(starMatch[1]);
              else importedVars.push(beforeBrace);
            }
          }
          return '';
        });

        const exportMatch = bodyWithoutImports.match(/export\s*\{([^}]*)\}\s*;?\s*$/);
        const exportsList = exportMatch
          ? exportMatch[1]
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
              .map((spec) => {
                const [local, exported] = spec.split(/\s+as\s+/);
                return {
                  local: local.trim(),
                  exported: (exported || local).trim(),
                };
              })
          : [];

        const rawBody = exportMatch
          ? bodyWithoutImports.slice(0, exportMatch.index)
          : bodyWithoutImports;

        const pureBody = rawBody
          .replace(/\b__VITE_PRELOAD__\b/g, 'void 0')
          .replace(/\bimport\.meta\b/g, '__mc_import_meta__')
          .replace(/\bimport\s*\(/g, '__mc_dyn_import__(');

        const returnStmt =
          exportsList.length > 0
            ? 'return {' +
              exportsList.map((e) => `${JSON.stringify(e.exported)}:${e.local}`).join(',') +
              '};'
            : '';
        const fullExecutableBody = returnStmt ? `${pureBody}\n${returnStmt}` : pureBody;

        const baseName = fileName.replace(/\.js$/, '');
        const partImports = [];
        const partVars = [];

        for (let offset = 0, idx = 0; offset < fullExecutableBody.length; offset += PART_SLICE_CHARS, idx += 1) {
          const slice = fullExecutableBody.slice(offset, offset + PART_SLICE_CHARS);
          const partFileName = `${baseName}-p${idx}.js`;
          const relativePartPath = `./${partFileName.split('/').pop()}`;
          const partVar = `__mc_p${idx}`;

          this.emitFile({
            type: 'asset',
            fileName: partFileName,
            source: `export default ${JSON.stringify(slice)};\n`,
          });

          partImports.push(`import ${partVar} from "${relativePartPath}";`);
          partVars.push(partVar);
        }

        const uniqueImportedVars = [...new Set(importedVars)];
        const fnParamNames = [...uniqueImportedVars, '__mc_import_meta__', '__mc_dyn_import__'];
        const fnArgExprs = [...uniqueImportedVars, '__mc_import_meta__', '__mc_dyn_import__'];

        const runtimeHelpers = [
          'const __base=globalThis.__MC_BASE_URL__||import.meta.url;',
          'const __mc_import_meta__={url:__base};',
          'const __mc_dyn_import__=(u)=>globalThis.__mc_dyn_import__?globalThis.__mc_dyn_import__(u):import(typeof u==="string"&&(u.startsWith("./")||u.startsWith("../"))?new URL(u,__base).href:u);',
        ];

        if (exportsList.length > 0) {
          const exportBindings = exportsList
            .map((e, idx) => `const __mc_e${idx}=__mc_mod[${JSON.stringify(e.exported)}];`)
            .join('');
          const exportClause =
            'export{' +
            exportsList.map((e, idx) => `__mc_e${idx} as ${e.exported}`).join(',') +
            '};';

          item.code = [
            ...importStatements,
            ...partImports,
            ...runtimeHelpers,
            `const __mc_mod=new Function(${fnParamNames.map((n) => JSON.stringify(n)).join(',')},${partVars.join('+')})(${fnArgExprs.join(',')});`,
            exportBindings,
            exportClause,
          ].join('\n');
        } else {
          item.code = [
            ...importStatements,
            ...partImports,
            ...runtimeHelpers,
            `new Function(${fnParamNames.map((n) => JSON.stringify(n)).join(',')},${partVars.join('+')})(${fnArgExprs.join(',')});`,
          ].join('\n');
        }
      }

      // Pass 3: Replace static <script type="module" src="./index-....js"> and
      // <link rel="stylesheet" href="./index-....css"> in dist/index.html with the
      // HyperBEAM Envelope Unwrapper / ImportMap Bootstrapper inline script.
      const htmlAsset = bundle['index.html'];
      if (htmlAsset && typeof htmlAsset.source === 'string') {
        const scriptRe = /<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["'](\.\/[^"']+\.js)["'][^>]*>\s*<\/script>/i;
        const cssRe = /<link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref=["'](\.\/[^"']+\.css)["'][^>]*>/i;

        const scriptMatch = htmlAsset.source.match(scriptRe);
        const cssMatch = htmlAsset.source.match(cssRe);

        if (scriptMatch) {
          const entryJs = scriptMatch[1];
          const entryCss = cssMatch ? cssMatch[1] : '';

          const bootstrapScript = `<script>
(function(){
  const ENTRY_JS = ${JSON.stringify(entryJs)};
  const ENTRY_CSS = ${JSON.stringify(entryCss)};
  const p = location.pathname;
  const basePath = (p.endsWith("/") || p.endsWith(".html")) ? p.replace(/[^/]*$/, "") : p + "/";
  const baseUrl = location.origin + basePath;
  globalThis.global = globalThis;
  globalThis.__MC_BASE_URL__ = baseUrl;
  globalThis.__mc_dyn_import__ = (u) =>
    import(
      typeof u === "string" && (u.startsWith("./") || u.startsWith("../"))
        ? new URL(u, baseUrl).href
        : u
    );

  function unwrapEnvelope(text, ct) {
    const trimmed = text.trimStart();
    if ((ct && ct.includes("application/json")) || trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (
          parsed &&
          typeof parsed === "object" &&
          typeof parsed.body === "string" &&
          (parsed.commitments || parsed["raw-id"] || parsed["content-type"])
        ) {
          return { body: parsed.body, isEnvelope: true };
        }
      } catch {}
    }
    return { body: text, isEnvelope: false };
  }

  async function fetchAssetRaw(url) {
    const fullUrl = new URL(url, baseUrl).href;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(fullUrl);
        if (!response.ok) throw new Error("HTTP " + response.status);
        const ct = response.headers.get("content-type") || "";
        const text = await response.text();
        return unwrapEnvelope(text, ct);
      } catch (err) {
        if (attempt === 2) throw err;
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
      }
    }
  }

  async function fetchAssetText(url) {
    const res = await fetchAssetRaw(url);
    return res.body;
  }

  const domReady =
    document.readyState === "loading"
      ? new Promise((r) => addEventListener("DOMContentLoaded", r, { once: true }))
      : Promise.resolve();

  (async () => {
    try {
      const cssPromise = ENTRY_CSS
        ? fetchAssetText(ENTRY_CSS)
            .then((css) => {
              const style = document.createElement("style");
              style.textContent = css;
              document.head.appendChild(style);
            })
            .catch((e) => console.error("[MC Loader] CSS error:", e))
        : Promise.resolve();

      const blobMap = new Map();
      const STATIC_IMPORT_RE = /((?:from|import)\\s*)(["'])(\\.\\/[^"']+\\.js)\\2/g;
      let subgraphLock = Promise.resolve();

      function toRelSpec(u) {
        if (typeof u !== "string") return null;
        if (u.startsWith("./")) return u;
        if (u.startsWith(baseUrl)) return "./" + u.slice(baseUrl.length);
        return null;
      }

      async function loadSubgraphAsBlobs(entrySpecs) {
        // Step 1: BFS download of module texts without deadlock
        const codeMap = new Map();
        const depsMap = new Map();
        const seen = new Set();
        let frontier = [];

        for (const spec of entrySpecs) {
          if (!blobMap.has(spec) && !seen.has(spec)) {
            seen.add(spec);
            frontier.push(spec);
          }
        }

        while (frontier.length > 0) {
          await Promise.all(
            frontier.map(async (spec) => {
              const text = await fetchAssetText(spec);
              codeMap.set(spec, text);
            })
          );

          const next = [];
          for (const spec of frontier) {
            if (/-p\\d+\\.js$/.test(spec)) {
              depsMap.set(spec, []);
              continue;
            }
            const rawCode = codeMap.get(spec) || "";
            const fileDeps = [];
            for (const m of rawCode.matchAll(STATIC_IMPORT_RE)) {
              const dep = m[3];
              fileDeps.push(dep);
              if (!blobMap.has(dep) && !seen.has(dep)) {
                seen.add(dep);
                next.push(dep);
              }
            }
            depsMap.set(spec, fileDeps);
          }
          frontier = next;
        }

        // Step 2: Topological bottom-up Blob creation (leaves -> root)
        const visiting = new Set();
        function buildBlob(relSpec) {
          if (blobMap.has(relSpec)) return blobMap.get(relSpec);
          if (visiting.has(relSpec) || !codeMap.has(relSpec)) return null;
          visiting.add(relSpec);

          const deps = depsMap.get(relSpec) || [];
          for (const dep of deps) {
            buildBlob(dep);
          }

          let rewrittenCode = codeMap.get(relSpec);
          if (!/-p\\d+\\.js$/.test(relSpec)) {
            rewrittenCode = rewrittenCode.replace(
              STATIC_IMPORT_RE,
              (full, kw, q, spec) => {
                const depBlobUrl = blobMap.get(spec);
                return depBlobUrl ? kw + q + depBlobUrl + q : full;
              }
            );
          }

          const blobUrl = URL.createObjectURL(
            new Blob([rewrittenCode], { type: "application/javascript" })
          );
          blobMap.set(relSpec, blobUrl);
          blobMap.set(new URL(relSpec, baseUrl).href, blobUrl);
          visiting.delete(relSpec);
          return blobUrl;
        }

        for (const [relSpec] of codeMap) {
          buildBlob(relSpec);
        }

        return blobMap.get(entrySpecs[0]);
      }

      globalThis.__mc_dyn_import__ = async (u) => {
        const rel = toRelSpec(u);
        if (rel) {
          if (!blobMap.has(rel)) {
            subgraphLock = subgraphLock.then(() => loadSubgraphAsBlobs([rel]));
            await subgraphLock;
          }
          return import(blobMap.get(rel));
        }
        return import(u);
      };

      const [entryBlobUrl] = await Promise.all([
        loadSubgraphAsBlobs([ENTRY_JS]),
        cssPromise,
        domReady,
      ]);

      await import(entryBlobUrl);
    } catch (err) {
      console.error("[MC Bootstrap Fatal]", err);
    }
  })();
})();
</script>`;

          let html = htmlAsset.source;
          if (cssMatch) html = html.replace(cssRe, '');
          html = html.replace(scriptRe, () => bootstrapScript);
          htmlAsset.source = html;
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    arweavePermawebChunkLimitPlugin(),
  ],
  base: './',
  build: {
    outDir: 'dist',
    assetsDir: '.',
    modulePreload: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          // Keep @privy-io and @reown/@walletconnect in their own natural code-split chunks
          // so lazy modal screens (LandingScreen, ConnectEmailForm, etc.) stay small native ES modules
          if (id.includes('@privy-io') || id.includes('@reown') || id.includes('@walletconnect')) {
            return undefined;
          }
          if (id.includes('react-dom')) return 'vendor-react-dom';
          if (id.includes('react-router') || id.includes('@remix-run')) return 'vendor-router';
          if (id.includes('/react/') || id.includes('scheduler')) return 'vendor-react';
          if (id.includes('@tanstack/react-query')) return 'vendor-query';
          if (id.includes('qrcode.react') || id.includes('/qrcode/')) return 'vendor-qrcode';
          if (id.includes('@tensorflow-models')) return 'vendor-tf-models';
          if (id.includes('@tensorflow/tfjs-core')) return 'vendor-tf-core';
          if (id.includes('@tensorflow/tfjs-backend-cpu')) return 'vendor-tf-cpu';
          if (id.includes('@tensorflow/tfjs-backend-webgl')) return 'vendor-tf-webgl';
          if (id.includes('@tensorflow/tfjs-converter')) return 'vendor-tf-converter';
          if (id.includes('@tensorflow/tfjs')) return 'vendor-tf';
          if (id.includes('@mediapipe')) return 'vendor-mediapipe';
          if (id.includes('viem/_esm/chains')) return 'vendor-viem-chains';
          if (id.includes('viem/_esm/actions')) return 'vendor-viem-actions';
          if (id.includes('viem/_esm/utils')) return 'vendor-viem-utils';
          if (id.includes('viem')) return 'vendor-viem-core';
          if (id.includes('/wagmi/') || id.includes('@wagmi/')) return 'vendor-wagmi';
          if (id.includes('@noble') || id.includes('@scure')) return 'vendor-crypto';
          if (id.includes('ox/')) return 'vendor-ox';
          if (id.includes('zod')) return 'vendor-zod';
          if (id.includes('styled-components') || id.includes('stylis')) return 'vendor-styled';
          if (id.includes('@heroicons') || id.includes('lucide-react')) return 'vendor-icons';
          return undefined;
        },
      },
    },
  },
  define: { global: 'globalThis' },
});
