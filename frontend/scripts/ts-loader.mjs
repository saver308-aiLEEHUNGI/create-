/**
 * Node 20 에서도 `node --test tests/` 가 TypeScript 모듈(src/lib/*.ts 등)을 그대로 import 할 수 있게
 * typescript(devDependency) 로 즉석 transpile 하는 ESM 로더.
 *  · resolve: "@/..." 별칭 → frontend/src/... , 확장자 없는 상대 경로 → .ts/.tsx/... 시도
 *  · load   : .ts/.tsx → ESM JavaScript 로 변환 (Node 22.6+ 의 기본 타입 스트리핑과 같은 결과)
 *
 * 사용: node --import ./scripts/ts-register.mjs --test tests/
 */
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import ts from "typescript";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(HERE, "../src");
const EXTENSIONS = [".ts", ".tsx", ".mjs", ".js", "/index.ts", "/index.tsx", "/index.js"];

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const base = path.join(SRC_ROOT, specifier.slice(2));
    const candidates = [base, ...EXTENSIONS.map((ext) => base + ext)];
    const hit = candidates.find(isFile);
    if (hit) return { url: pathToFileURL(hit).href, shortCircuit: true };
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
    const parentDir = path.dirname(fileURLToPath(context.parentURL));
    const base = path.resolve(parentDir, specifier);
    if (!isFile(base)) {
      const hit = EXTENSIONS.map((ext) => base + ext).find(isFile);
      if (hit) return { url: pathToFileURL(hit).href, shortCircuit: true };
    }
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.startsWith("file:") && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
    const filename = fileURLToPath(url);
    const source = fs.readFileSync(filename, "utf8");
    const out = ts.transpileModule(source, {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
        verbatimModuleSyntax: false,
        isolatedModules: true,
      },
    });
    return { format: "module", source: out.outputText, shortCircuit: true };
  }
  return nextLoad(url, context);
}
