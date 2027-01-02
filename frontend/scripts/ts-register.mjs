// node --import ./scripts/ts-register.mjs --test tests/  → ts-loader 등록
import { register } from "node:module";
register("./ts-loader.mjs", import.meta.url);
