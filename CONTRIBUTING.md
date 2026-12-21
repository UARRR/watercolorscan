# Contributing

Run the editor as described in the README. To exercise import, automatic recovery, export and discard, run the following in a second terminal with Node.js 22 or newer.

    npm install --no-save --package-lock=false playwright
    npx playwright install chromium webkit
    node smoke.cjs

Use synthetic examples in bug reports. Keep private artwork, exported images, browser storage and identifying metadata out of issues and commits. Include browser version, steps, expected behavior and actual behavior.

For color changes, compare pale gradients, paper grain and neutral ink across several backgrounds. Describe any tradeoffs. Keep processing local and preserve keyboard and touch access. Submit focused changes under GPL-3.0-only with test results and retain third-party notices.
