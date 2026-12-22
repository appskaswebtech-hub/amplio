/** The app's own popups (<dialog className="ap-dialog">): frame, header, close button, footer buttons. */
export const DIALOG_CSS = `
html:has(.ap-dialog[open]){overflow:hidden}
.ap-dialog{box-sizing:border-box;width:min(620px,calc(100vw - 32px));max-width:none;max-height:min(620px,calc(100vh - 32px));margin:auto;padding:0;border:0;border-radius:16px;background:#fff;color:#303030;box-shadow:0 0 0 1px rgba(0,0,0,.06),0 24px 48px -12px rgba(0,0,0,.32);overflow:hidden;font-family:var(--p-font-family-sans,Inter,-apple-system,BlinkMacSystemFont,"San Francisco","Segoe UI",Roboto,"Helvetica Neue",sans-serif);font-size:13px;line-height:20px}
.ap-dialog[open]{display:flex;flex-direction:column}
.ap-dialog::backdrop{background:rgba(0,0,0,.5)}
.ap-head{flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px 14px 20px}
.ap-heading{margin:0;font-size:14px;line-height:20px;font-weight:650;color:#303030}
.ap-close{all:unset;box-sizing:border-box;flex:none;width:30px;height:30px;border-radius:50%;background:transparent;display:grid;place-items:center;cursor:pointer}
.ap-close:hover{background:#e3e3e3}
.ap-close:active{background:#d4d4d4}
.ap-close:focus-visible,.ap-btn:focus-visible{outline:2px solid #005bd3;outline-offset:1px}
.ap-body{flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain}
.ap-foot{flex:none;display:flex;justify-content:flex-end;gap:8px;padding:16px 16px 14px}
/* A padded body and a footer with a divider (AppDialog, Strategy discount). */
.ap-pad{padding:4px 16px 16px}
.ap-foot.ap-ruled{margin:0 16px;padding:12px 0 16px;border-top:1px solid #e3e3e3}
.ap-btn{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 12px;border-radius:12px;background:#fff;box-shadow:inset 0 0 0 1px #e3e3e3,0 1px 0 rgba(0,0,0,.05);font-family:inherit;font-size:12px;line-height:16px;font-weight:650;color:#303030;cursor:pointer}
.ap-btn:hover{background:#f7f7f7}
.ap-btn.primary{background:#303030;box-shadow:inset 0 -1px 0 #000;color:#fff}
.ap-btn.primary:hover{background:#1a1a1a}
.ap-btn.primary:disabled{background:#dadada;box-shadow:none;color:#fff;cursor:default}
`;
