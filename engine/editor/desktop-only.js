// Tovi needs room for its two side panels and the canvas, and a pointer for its handles. Computers and tablets
// (an iPad is best held sideways, with a keyboard and trackpad) have that; a phone doesn't. On a phone this runs
// first (in <head>, before anything else loads), stops the page, and shows a short note instead.
(function () {
  var ua = navigator.userAgent || '';
  var touchOnly = window.matchMedia && matchMedia('(hover: none) and (pointer: coarse)').matches;
  var mobileUA = /Android|iPhone|iPod|Mobile/i.test(ua);
  // A phone is a touch device whose short side is under 600px; every tablet (iPad mini included) is wider.
  var shortSide = Math.min(screen.width || 0, screen.height || 0) || Math.min(innerWidth, innerHeight);
  if (!((touchOnly || mobileUA) && shortSide < 600)) return;
  window.TOVI_DESKTOP_ONLY = true;
  try { window.stop(); } catch (e) { /* older browsers: the replaced page below still hides the editor */ }
  var css = ':root{color-scheme:dark;--bg:#1C1C1C;--tile:#2F2F2F;--ink:#EEEEEE;--ink2:#A6A6A6;--btn:#2F2F2F;--btnHi:#3A3A3A}'
    + '@media (prefers-color-scheme: light){:root{color-scheme:light;--bg:#F5F5F5;--tile:#FFFFFF;--ink:#1C1C1C;--ink2:#636363;--btn:#FFFFFF;--btnHi:#F0F0F0}}'
    + '*{box-sizing:border-box;margin:0}'
    + 'html,body{height:100%}'
    + 'body{background:var(--bg);color:var(--ink);font:400 15px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;display:flex;align-items:center;justify-content:center;padding:24px 16px}'
    + '.dO{width:100%;max-width:320px;display:flex;flex-direction:column;align-items:center;text-align:center}'
    + '.dO .ic{width:56px;height:56px;border-radius:14px;background:var(--tile);display:grid;place-items:center;color:var(--ink);box-shadow:inset 0 1px #ffffff0d,inset 0 0 1px .5px #ffffff14,0 1px .5px #0000001a,0 0 3px -1px #000000aa}'
    + '@media (prefers-color-scheme: light){.dO .ic,.dO button{box-shadow:0 0 0 .5px rgba(0,0,0,.08),0 1px 1px rgba(0,0,0,.035),0 1px 2px -1px rgba(0,0,0,.06)}}'
    + '.dO h1{margin-top:20px;font-size:20px;line-height:26px;font-weight:500;letter-spacing:-.01em;text-wrap:balance}'
    + '.dO p{margin-top:8px;color:var(--ink2);text-wrap:pretty}'
    + '.dO button{margin-top:24px;height:44px;padding:0 18px;border:0;border-radius:10px;background:var(--btn);color:var(--ink);font-family:inherit;font-size:15px;font-weight:500;line-height:1;box-shadow:inset 0 1px #ffffff0d,inset 0 0 1px .5px #ffffff14,0 1px .5px #0000001a,0 0 3px -1px #000000aa;transition:background .08s cubic-bezier(.2,0,0,1)}'
    + '.dO button:active{background:var(--btnHi)}';
  // Lucide "laptop", stroke kept at the house weight for its size.
  var icon = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.07" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 5a2 2 0 0 1 2 2v8.526a2 2 0 0 0 .212.897l1.068 2.127a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45l1.068-2.127A2 2 0 0 0 4 15.526V7a2 2 0 0 1 2-2z"/><path d="M20.054 15.987H3.946"/></svg>';
  document.documentElement.innerHTML = '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Open Tovi on a bigger screen</title><style>' + css + '</style></head>'
    + '<body><main class="dO"><div class="ic">' + icon + '</div>'
    + '<h1>Open Tovi on a bigger screen</h1>'
    + '<p>Tovi needs room for your design and its panels, so it works on a computer or tablet, not a phone. Open this link there.</p>'
    + '<button type="button" id="dOCopy">Copy link</button></main></body>';
  var b = document.getElementById('dOCopy');
  b.onclick = function () {
    var done = function () { b.textContent = 'Link copied'; setTimeout(function () { b.textContent = 'Copy link'; }, 1800); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(location.href).then(done, function () { b.textContent = location.href; });
    else b.textContent = location.href;
  };
})();
