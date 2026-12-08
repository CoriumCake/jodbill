// Secrets are not in wrangler.jsonc, so `wrangler types` does not know them.
// Set with: npx wrangler secret put GEMINI_API_KEY (locally: .dev.vars)
interface Env {
  GEMINI_API_KEY?: string;
}
