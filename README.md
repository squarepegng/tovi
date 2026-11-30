# Tovi

Design your real React app like Figma, then hand the changes to developers as one GitHub pull request.
Tovi opens the running product, lets you fix it by hand or by asking its AI, and writes the change into the code
the way a careful developer would.

## Try it in your browser

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/squarepegng/tovi?quickstart=1)

1. Click the button and sign in to GitHub. Choose **Create codespace**.
2. After a minute or two, Tovi opens in a new tab with the **Northfold** demo ready. If it doesn't, open the
   **Ports** tab and click the globe next to **Tovi (4100)**.
3. In Tovi, open **Settings → AI** and add your own key (Anthropic, Google Gemini or OpenAI) to use the AI.

The cloud computer is private to you. It runs on your GitHub account's free monthly hours (about 60 hours on this
size; only running time counts), pauses after 30 minutes without use, and keeps your changes until you delete it.
Tovi works on a computer or tablet, not a phone.

## Run it on your own computer

Needs Node.js 20 or newer and Git.

```bash
git clone https://github.com/squarepegng/tovi.git
cd tovi/engine && npm install
node bin/kerf-home.mjs        # then open http://localhost:4100
```

Works with React apps built with Vite or Next.js 13+, styled with Tailwind CSS v3 or v4. More in
[engine/README.md](engine/README.md).

## Feedback

Tovi is in early testing. Use **Report a problem** in Tovi's menu, or
[open an issue](https://github.com/squarepegng/tovi/issues).
