// The one page the CLI ever serves: the sign-in result, in the frame of the auth and daemon pages.
const MARK =
  'M143.8 33.7a13.2 13.2 0 00-23.6 0l-92.4 184.8a13.2 13.2 0 0015.4 18.6l66-18.9a13.2 13.2 0 ' +
  '009.5-12.7v-60.3a13.2 13.2 0 1126.4 0v60.3a13.2 13.2 0 009.6 12.7l66 18.9a13.2 13.2 0 ' +
  '0015.4-18.6l-92.3-184.8z';

// Dark only, as those pages are. Inline, with system fonts: the page loads nothing.
const STYLE = `
*{box-sizing:border-box}
html{color-scheme:dark}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;gap:40px;overflow-x:hidden;
padding:24px clamp(20px,3vw,32px);background:#020204;color:#f4f5f7;
font:15px/1.55 system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}
.shape{position:fixed;z-index:-1;right:-16%;bottom:-36%;width:min(760px,120%);fill:#0d0f17;
pointer-events:none}
header{display:flex;align-items:center;gap:10px;font-weight:600}
main{width:100%;max-width:400px;margin:auto;display:flex;flex-direction:column;gap:24px;
overflow-wrap:anywhere}
h1{margin:0 0 12px;font-size:34px;line-height:1.12;font-weight:600;letter-spacing:-.025em;
text-wrap:balance}
p{margin:0;color:#adb0b6}
.err .detail{padding:10px 12px;border-radius:8px;font-size:13px;color:#ff8a8a;
border:1px solid #5c2b31;background:#1d0b0e}
.hint{font-size:13px;line-height:1.5;color:#868c94}
.open{display:flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;
border:1px solid #f3a52b;border-radius:8px;background:#f3a52b;color:#020204;font-size:14px;
font-weight:600;text-decoration:none}
.open:hover{border-color:#f4f5f7}
a:focus-visible{outline:2px solid #f3a52b;outline-offset:2px}
footer{min-height:20px;font-size:13px}
footer a{color:#adb0b6;text-decoration:none}
footer a:hover{color:#f4f5f7}
@media (max-width:599px){.shape{right:-34%;bottom:-46%;width:440px}footer a{display:none}}
`;

const SHAPE = `<svg class="shape" viewBox="26 26 212 214" aria-hidden="true"><path d="${MARK}"/></svg>`;

const WORDMARK =
  `<header><svg width="24" height="24" viewBox="48 48 416 416" aria-hidden="true">` +
  `<rect x="48" y="48" width="416" height="416" rx="83" fill="#f3a52b"/>` +
  `<path transform="translate(73.7,73.7) scale(1.3812)" d="${MARK}"/></svg>agentage</header>`;

const FOOTER = '<footer><a href="https://agentage.io/docs">Documentation</a></footer>';

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

// The error text comes from the authorization server's redirect: never trust it as markup.
export const escapeHtml = (text: string): string => text.replace(/[&<>"]/g, (c) => ESCAPES[c] ?? c);

// A success with a return link (the desktop deep link) hands over to the app; the text stays.
const handOver = (link: string | undefined): { head: string; body: string } => {
  if (!link) return { head: '', body: '' };
  const href = escapeHtml(link);
  return {
    head: `<meta http-equiv="refresh" content="0;url=${href}">`,
    body: `<a class="open" href="${href}">Open the agentage app</a>`,
  };
};

export const callbackPage = (ok: boolean, detail: string, returnLink?: string): string => {
  const kind = ok ? 'ok' : 'err';
  const title = ok ? 'Signed in' : 'Sign-in failed';
  const hint = ok ? 'You can close this tab.' : 'Run agentage setup again to retry.';
  const back = handOver(ok ? returnLink : undefined);
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${back.head}` +
    `<title>${title} - agentage</title><style>${STYLE}</style></head><body>${SHAPE}${WORDMARK}` +
    `<main class="card ${kind}"><div><h1>${title}</h1><p class="detail">${escapeHtml(detail)}</p></div>` +
    `${back.body}<p class="hint">${hint}</p></main>${FOOTER}</body></html>`
  );
};
