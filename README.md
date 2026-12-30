# Zephyr

Source for https://zephyrplz.com. Cloudflare Pages builds the main branch with `node build.mjs` and publishes `dist`. Only the homepage, script, stylesheet and assets directory are included. Earlier artwork at the repository root is retained outside the published directory.

Run `node build.mjs` and then `python3 -m http.server 8124 --directory dist` to preview. The build updates asset URLs whenever their contents change so returning visitors see matching styles and scripts.

Production uses the existing Cloudflare Pages project `zephyr-chroma`. Push to `main` for production or use a separate branch for a preview. Check the deployed commit in Pages before considering a release complete.
