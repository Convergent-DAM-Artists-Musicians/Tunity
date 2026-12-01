// Lets tests import app TypeScript the way Next.js does: "@/x" and extensionless "./x" resolve to .ts files.
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    let url;
    if (specifier.startsWith("@/")) url = new URL(specifier.slice(2), root);
    else if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith(root.href))
      url = new URL(specifier, context.parentURL);
    if (url && !/\.[cm]?[jt]sx?$|\.json$/.test(url.pathname))
      for (const ext of [".ts", ".tsx", "/index.ts"])
        if (existsSync(fileURLToPath(url.href + ext))) return next(url.href + ext, context);
    if (url && specifier.startsWith("@/")) return next(url.href, context);
    return next(specifier, context);
  },
});
