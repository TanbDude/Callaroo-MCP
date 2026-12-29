import {createHash} from 'node:crypto';
import type {ServerResponse} from 'node:http';
export const esc=(s:unknown)=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const css=`
:root{color-scheme:light;--ink:#132b2a;--muted:#49625e;--surface:#fff;--line:#b2c6bf;--accent:#095c50;--accent-dark:#06433b;--wash:#f0f5f1;--warm:#fff4d7;--warn:#68470c;--red:#8d2631}
*{box-sizing:border-box}
body{margin:0;background:var(--wash);color:var(--ink);font:1rem/1.65 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
header{background:var(--accent-dark);color:#fff;padding:1.15rem 1.25rem}
header .bar{max-width:54rem;margin:auto;display:flex;align-items:center;justify-content:space-between;gap:.75rem;flex-wrap:wrap}
.brand{font-size:1.25rem;letter-spacing:.025em;font-weight:800}
.badge{font-size:.82rem;letter-spacing:.04em;border:1px solid #b6ddd3;border-radius:2rem;padding:.18rem .7rem;color:#fff}
main{max-width:54rem;margin:0 auto;padding:1.5rem 1rem 3rem}
.panel{padding:clamp(1rem,4vw,2.2rem);border:1px solid var(--line);border-radius:1rem;background:var(--surface);box-shadow:0 .7rem 2rem #163a3010;margin:1rem 0}
h1,h2,h3{line-height:1.22;margin:0 0 .8rem}
h1{font-size:clamp(1.8rem,5vw,2.65rem);letter-spacing:-.035em}
h2{font-size:1.32rem}
p{margin:.6rem 0 1rem}
nav{font-size:.9rem;display:flex;gap:.7rem;flex-wrap:wrap;color:var(--muted)}
.steps{display:flex;list-style:none;padding:0;margin:1rem 0;gap:.7rem;flex-wrap:wrap}
.steps li{border:1px solid var(--line);border-radius:.5rem;padding:.35rem .65rem;min-height:2.4rem}
.steps [aria-current]{font-weight:700;border:2px solid var(--accent);background:#edf8f4}
.notice{padding:.85rem 1rem;border:1px solid #dbc18a;border-left:5px solid #a26a15;background:var(--warm);color:var(--warn);border-radius:.5rem}
.subtle{background:#eff6f3;border:1px solid var(--line);padding:.85rem 1rem;border-radius:.55rem}
label{display:block;font-weight:700;margin:.75rem 0 .5rem}
input:not([type=hidden]),select{font:inherit;color:var(--ink);display:block;width:100%;max-width:34rem;min-height:3rem;padding:.65rem;border:1px solid #66877f;border-radius:.5rem;background:#fff;margin-top:.4rem}
button,.button{font:inherit;font-weight:700;display:inline-flex;align-items:center;justify-content:center;min-height:3rem;padding:.6rem 1rem;border:2px solid var(--accent);border-radius:.55rem;background:var(--accent);color:white;cursor:pointer;text-decoration:none;line-height:1.35}
button:hover,.button:hover{background:var(--accent-dark)}
button.secondary{background:#fff;color:var(--red);border-color:var(--red)}
button.secondary:hover{background:#fff4f4}
a{color:var(--accent);font-weight:650;text-underline-offset:.18rem}
a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid #6541a3;outline-offset:3px}
.actions{display:flex;gap:.8rem;flex-wrap:wrap;align-items:center;margin-top:1.1rem}
dl{margin:1rem 0;display:grid;grid-template-columns:minmax(9rem,1fr) minmax(0,2fr);gap:0}
dt,dd{padding:.65rem .4rem;margin:0;border-bottom:1px solid #d9e4df;overflow-wrap:anywhere}
dt{font-weight:700;color:var(--muted)}
dd{font-weight:550}
code{font: .96rem/1.5 ui-monospace,SFMono-Regular,monospace;background:#eef5f1;border-radius:.35rem;padding:.18rem .3rem;overflow-wrap:anywhere;word-break:break-word}
footer{color:var(--muted);font-size:.88rem;margin-top:1.6rem}
@media(max-width:38rem){dl{display:block}dt{border-bottom:none;padding-bottom:0}dd{padding-top:.1rem}.actions{display:grid;grid-template-columns:1fr}button{width:100%}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{scroll-behavior:auto!important}}
`;
const hash=createHash('sha256').update(css).digest('base64');
export function page(res:ServerResponse,body:string,options:{cookie?:string;step?:'Pair'|'Select'|'Review';title?:string;status?:number;clearCookie?:boolean}={}){
 const {cookie,step='Pair',title='Callaroo simulated review',status=200,clearCookie=false}=options;
 const cookieHeader=cookie?{'Set-Cookie':'wf_review='+cookie+'; HttpOnly; SameSite=Strict; Path=/review; Max-Age=120'}:clearCookie?{'Set-Cookie':'wf_review=; HttpOnly; SameSite=Strict; Path=/review; Max-Age=0'}:{};
 const steps=['Pair','Select','Review'].map((s,i)=>'<li'+(step===s?' aria-current="step"':'')+'>'+Number(i+1)+'. '+s+'</li>').join('');
 res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'sha256-"+hash+"'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',...cookieHeader}).end('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+' | Callaroo local fixture</title><style>'+css+'</style></head><body><header><div class="bar"><span class="brand">Callaroo / Local lab</span><span class="badge">SIMULATION ONLY</span></div></header><main id="main"><nav aria-label="Local workflow steps"><ol class="steps">'+steps+'</ol></nav><div class="notice"><strong>Fictional recipients and seconds only. No real calls.</strong> No charges, no real contacts and no audio recording.</div><section class="panel"><h1>'+esc(title)+'</h1>'+body+'</section><footer>Local isolated fixture · Approval does not start a call · Capture of fictional transcript text requires a separate trusted operator decision</footer></main></body></html>');
}
