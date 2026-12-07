import type { NextConfig } from "next";
import path from "path";

const isDev = process.env.NODE_ENV === "development";

// Content Security Policy. Kept in next.config (not netlify.toml) so it also
// applies under `next dev` and can be tested locally; Netlify's Next.js
// runtime serves these headers in production.
//
// - 'unsafe-inline' scripts: Next.js inlines small bootstrap scripts; the
//   alternative is a per-request nonce, which forces every page to render
//   dynamically. 'unsafe-eval' is dev-only (React's dev error overlay).
// - accounts.google.com: Google Identity Services sign-in button
//   (src/components/GoogleSignInButton.tsx) loads its script and stylesheet
//   from there, renders the button in an iframe, and calls back to it.
// - *.supabase.co: auth and database requests (dev and prod are different
//   project subdomains). wss:// covers Supabase Realtime if it's ever used.
// - Images are self-hosted or data:/blob: URLs (avatars and group banners are
//   stored as data: URLs; see src/lib/avatar.ts).
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""} https://accounts.google.com/gsi/client`,
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://accounts.google.com/gsi/",
  "frame-src https://accounts.google.com/gsi/",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  // Not in dev: it would try to upgrade http://localhost requests to https.
  ...(isDev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
  // Pin the workspace root explicitly — there's a stray package-lock.json in the
  // parent home directory that Next's auto-detection otherwise picks up instead,
  // which can lead Turbopack's dev file-watcher/cache astray.
  turbopack: {
    root: path.resolve(__dirname),
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          // Legacy equivalent of frame-ancestors 'none' for older browsers.
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Must allow popups: Google sign-in can open a popup that has to
          // message back to this page.
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
        ],
      },
    ];
  },
};

export default nextConfig;
