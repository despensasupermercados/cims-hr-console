// src/relief_ui.js
// Relief board — front end (Phase 3). Served at GET /relief (session-gated).
// Crew change at TURNAROUND ports only. Sign-on/off selects are minimalist: a short flat list of
// the nearest turnaround ports, shown as "CITY · date". Sign-on defaults to "follows printer";
// sign-off defaults to the first turnaround past the minimum contract (6mo; Azamara 5mo). "custom" overrides.
export const RELIEF_HTML = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>CIMS Keyman — Relief board</title>
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/tabler-icons/3.31.0/tabler-icons.min.css">
<style>
:root{--surface-2:#fff;--surface-1:#f4f3ee;--surface-0:#faf9f5;--border:rgba(20,24,38,.11);--border-strong:rgba(20,24,38,.22);--text-primary:#1b2a4a;--text-secondary:#5b6472;--text-muted:#8b93a1;--text-accent:#1f5fa8;--bg-accent:#e8f1fb;--border-accent:#9cc3ec;--text-success:#1f7a3d;--bg-success:#e3f5e8;--border-success:#57cc7a;--text-warning:#9a6410;--bg-warning:#fbeed6;--text-danger:#b0342f;--bg-danger:#fbe7e6;--radius:8px;--font-sans:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,Helvetica,Arial,sans-serif}
@media(prefers-color-scheme:dark){:root{--surface-2:#1c212b;--surface-1:#252b36;--surface-0:#161a22;--border:rgba(255,255,255,.12);--border-strong:rgba(255,255,255,.24);--text-primary:#e7ebf2;--text-secondary:#a7b0be;--text-muted:#7c8697;--text-accent:#79b0e8;--bg-accent:#16324e;--border-accent:#2f6ba3;--text-success:#6ed08d;--bg-success:#173a24;--border-success:#2f7d47;--text-warning:#e2b268;--bg-warning:#3d2f14;--text-danger:#e88a86;--bg-danger:#3d1f1e}}
*{box-sizing:border-box}body{margin:0;background:var(--surface-0);color:var(--text-primary);font-family:var(--font-sans);line-height:1.6}
.wrap{max-width:1040px;margin:0 auto;padding:24px 22px 60px}
h1{font-size:19px;margin:0 0 2px;font-weight:600}.sub{font-size:12.5px;color:var(--text-secondary);margin:0 0 16px}
input,select,button{font-family:inherit}
input[type=text],input[type=date],select{width:100%;height:36px;padding:0 10px;font-size:14px;border:.5px solid var(--border);border-radius:var(--radius);background:var(--surface-2);color:var(--text-primary);outline:none}
select:focus,input:focus{box-shadow:0 0 0 2px var(--bg-accent);border-color:var(--text-accent)}
.btn{cursor:pointer;background:var(--surface-2);border:.5px solid var(--border-strong);border-radius:var(--radius);color:var(--text-primary);font-size:13px;padding:7px 12px;margin:0 6px 6px 0}
.btn:hover{background:var(--surface-1)}
.metrics{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}.metric{background:var(--surface-1);border-radius:var(--radius);padding:9px 12px;font-size:13px}.mn{font-size:18px;font-weight:600}
.reset{font-size:12px;color:var(--text-accent);background:var(--bg-accent);border:.5px solid var(--border-accent);border-radius:20px;padding:4px 11px;cursor:pointer;display:none}
.ship{background:var(--surface-2);border:.5px solid var(--border);border-radius:12px;padding:.85rem 1rem;margin-bottom:10px}
.ship h3{margin:0 0 9px;font-size:15px;display:flex;align-items:center;gap:8px;font-weight:600}
.grip{cursor:grab;color:var(--text-muted);padding:2px 4px;border-radius:5px}.grip:hover{background:var(--surface-1)}
.ship.over{box-shadow:0 0 0 2px var(--text-accent)}.ship.drag{opacity:.45}
.row{display:flex;flex-wrap:wrap;gap:9px}
.card{border-radius:12px;padding:11px 13px;cursor:pointer;position:relative;transition:box-shadow .12s,opacity .12s}
.card[draggable=true]{cursor:grab}.card.cdrag{opacity:.4}
.printer{background:var(--surface-2);border:2px solid var(--border-success);flex:1 1 260px;min-width:230px}
.relief{background:var(--surface-2);border:2px solid var(--text-accent);flex:1 1 220px;min-width:205px}
.ghost{border:2px dashed var(--border);flex:1 1 210px;min-width:200px;display:flex;flex-direction:column;justify-content:center;color:var(--text-muted)}
.badge{position:absolute;top:10px;right:10px;font-size:11px;padding:3px 8px;border-radius:20px;font-weight:500}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:middle}
.line{font-size:13px;color:var(--text-secondary);margin:3px 0 0}
.tags{margin-top:8px;display:flex;flex-wrap:wrap;gap:5px}.t{font-size:10.5px;padding:2px 8px;border-radius:20px;background:var(--bg-success);color:var(--text-success);font-weight:500}
.hand{margin-top:9px;font-size:12px;padding:6px 11px;border-radius:var(--radius);display:flex;align-items:center;gap:7px}
.modal{position:fixed;inset:0;background:rgba(10,14,24,.44);display:none;align-items:flex-start;justify-content:center;padding:40px 16px;overflow:auto;z-index:50}
.modal.show{display:flex}
.cc{background:var(--surface-2);border:.5px solid var(--border);border-radius:12px;width:100%;max-width:600px;box-shadow:0 18px 50px rgba(10,14,24,.28)}
.cchd{display:flex;align-items:center;justify-content:space-between;padding:14px 16px 11px;border-bottom:.5px solid var(--border)}
.x{cursor:pointer;font-size:13px;color:var(--text-secondary);border:.5px solid var(--border-strong);border-radius:var(--radius);padding:5px 9px}
.lbl{font-size:11px;color:var(--text-muted);margin:14px 0 5px;text-transform:uppercase;letter-spacing:.04em;display:flex;align-items:center;gap:8px}
.mut{font-size:10.5px;color:var(--text-accent);cursor:pointer;text-transform:none;letter-spacing:0}
.chip{display:flex;align-items:center;gap:7px;padding:8px 10px;border-radius:var(--radius);font-size:13.5px;margin-top:2px;background:var(--surface-1);color:var(--text-secondary)}
.tog{display:inline-flex;align-items:center;gap:6px;font-size:12px;padding:6px 10px;border:.5px solid var(--border);border-radius:20px;margin:0 6px 6px 0;cursor:pointer;color:var(--text-secondary)}
.tog.on{border-color:var(--text-success);color:var(--text-success);background:var(--bg-success)}
.sw{width:24px;height:14px;border-radius:20px;background:var(--border-strong);position:relative}.sw.on{background:var(--text-success)}
.sw::after{content:"";position:absolute;top:2px;left:2px;width:10px;height:10px;border-radius:50%;background:var(--surface-2);transition:left .12s}.sw.on::after{left:12px}
.mb{margin:8px 0 10px}.mb .mbt{display:flex;gap:4px;background:var(--surface-2);border-radius:10px;padding:3px;margin-bottom:8px}.mb .mbt button{flex:1 1 0;border:0;border-radius:8px;padding:7px;font:600 12px inherit;font-family:inherit;cursor:pointer;background:transparent;color:var(--text-primary)}.mb .mbt button.on{background:var(--surface-1);box-shadow:0 1px 2px rgba(0,0,0,.08)}
.mb .mbl{border:.5px solid var(--border);border-radius:var(--radius);overflow:auto;max-height:300px}.mb .mbr{display:flex;align-items:center;gap:10px;padding:8px 10px;border-bottom:.5px solid var(--border);transition:background .14s}.mb .mbr:last-child{border-bottom:0}.mb .mbr:hover{background:var(--surface-2)}.mb .mbr.out{opacity:.72}
.mb .mbn{flex:1 1 0;min-width:0}.mb .mbn b{display:block;font-size:13px;font-weight:600}.mb .mbn span{display:block;font-size:11px;color:var(--text-muted)}.mb .mbn em{font-style:normal;color:var(--text-danger)}
.mb .mbh{flex:0 0 84px;text-align:right;font-size:11px;font-weight:600;color:var(--text-success)}.mb .mbh.out{color:var(--text-warning)}.mb .mbh i{display:block;height:3px;border-radius:2px;background:var(--surface-2);margin-top:4px;overflow:hidden}.mb .mbh i b{display:block;height:100%;background:var(--text-success);opacity:.55;border-radius:2px}.mb .mbh.out i b{background:var(--text-warning)}
.mb .mbp{border:.5px solid var(--border);background:var(--surface-1);color:var(--text-primary);border-radius:8px;padding:6px 10px;font:600 12px inherit;font-family:inherit;cursor:pointer;transition:background .15s,color .15s}.mb .mbp:hover{background:var(--text-primary);color:var(--surface-1)}
.mb .mbe{padding:10px;font-size:12px;color:var(--text-muted)}
.dblk{display:flex;flex-direction:column;gap:6px;margin-bottom:4px}.drow{display:flex;gap:10px;align-items:flex-start}.drow .dk{flex:0 0 96px;font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--text-muted);padding-top:3px}.drow .dv{display:flex;flex-wrap:wrap;gap:5px}
.dtag{font-size:10px;font-weight:800;letter-spacing:.06em;line-height:18px;padding:0 8px;border-radius:9px;border:.5px solid transparent;white-space:nowrap}.dtag.bad{background:var(--bg-danger);color:var(--text-danger)}.dtag.due{background:var(--bg-warning);color:var(--text-warning)}.dtag.ok{background:var(--bg-success);color:var(--text-success)}.dtag.mis{background:var(--surface-2);color:var(--text-muted)}
.drop{border:.5px solid var(--border);border-radius:var(--radius);margin-top:4px;max-height:150px;overflow:auto;background:var(--surface-2);display:none}
.opt{padding:8px 12px;font-size:14px;cursor:pointer}.opt:hover{background:var(--surface-1)}
.empty{color:var(--text-muted);font-size:14px;padding:30px 0;text-align:center}
.ghost.crit{border-color:var(--text-danger);background:var(--bg-danger);color:var(--text-danger)}
.ghost.due{border-color:var(--text-warning);background:var(--bg-warning);color:var(--text-warning)}
.derive{font-size:12px;color:var(--text-muted);margin-top:6px;min-height:16px}
.wrow{display:flex;align-items:center;justify-content:space-between;padding:9px 11px;border:.5px solid var(--border);border-radius:var(--radius);margin-top:6px;font-size:13.5px}
.wbtn{margin:0;padding:5px 10px;font-size:12px}
.sent{font-size:12px;color:var(--text-muted)}.sent.ok{color:var(--text-success)}
.cmt{font-size:13px;padding:8px 10px;border-radius:var(--radius);background:var(--surface-1);margin-top:6px}.cmt .cmeta{font-size:11px;color:var(--text-muted);margin-top:3px}
.match{cursor:pointer;background:var(--surface-2);border:.5px solid var(--border-accent);color:var(--text-accent);border-radius:var(--radius);font-size:12.5px;padding:6px 11px;margin-top:9px;display:inline-flex;align-items:center;gap:6px}
</style></head><body>
<div class="wrap">
  <h1>Relief board</h1>
  <p class="sub">Crew change at turnaround ports. A reliever follows the printer's sign-off, then signs off at the next turnaround ~6 months out. Drag a reliever to reassign · ⠿ to reorder · Esc to close. <span id="today"></span></p>
  <div style="display:flex;gap:10px;align-items:center;margin-bottom:12px"><span id="reset" class="reset" onclick="RB.resetSort()"><i class="ti ti-arrow-back-up"></i> Reset to urgency</span></div>
  <div class="metrics" id="metrics"></div>
  <div id="board"></div>

  <div class="modal" id="modal">
    <div class="cc" onclick="event.stopPropagation()">
      <div class="cchd"><div><div id="mtitle" style="font-size:16px;font-weight:600">Contract</div><div id="msub" style="font-size:12px;color:var(--text-muted);margin-top:2px"></div></div>
        <div style="display:flex;gap:10px;align-items:center"><span style="font-size:11px;color:var(--text-muted)"><i class="ti ti-command"></i> Esc</span><span class="x" onclick="RB.close()"><i class="ti ti-x"></i> Close</span></div></div>
      <div style="padding:6px 16px 16px">
        <div id="mbanner" style="display:none"></div>
        <div id="mbench" style="display:none"></div>
        <div class="lbl">Crew member<span id="mreq" style="color:var(--text-danger);text-transform:none;letter-spacing:0"> — pick a seafarer to save this card</span></div>
        <input type="text" id="mcrew" placeholder="Search crew…" autocomplete="off" oninput="RB.filter()" onfocus="RB.filter()">
        <div id="mdrop" class="drop"></div>
        <div id="mpicked" style="display:none;margin-top:6px;font-size:14px"></div>
        <div class="lbl">Ship</div><select id="mship" onchange="RB.shipChange()"></select><div id="mshiphelp" class="derive">Preloaded from the slot. Change it to reassign — cities re-derive.</div>
        <div id="mdates"></div>
        <div class="lbl">Confirmed<span style="color:var(--text-muted);text-transform:none;letter-spacing:0;font-weight:400"> — shows as green tags on the card</span></div><div id="mtogs"></div><div class="lbl" id="mworklbl">Sign-off workflow</div><div id="mwork"></div><div id="mdocs"></div><div class="lbl">Comment</div><div id="mcmts"></div><div style="display:flex;gap:8px;margin-top:6px"><input type="text" id="mcmt" placeholder="Add a note…" autocomplete="off"><button class="btn" style="white-space:nowrap;margin:0" onclick="RB.addComment()"><i class="ti ti-plus"></i> Post</button></div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:18px;padding-top:12px;border-top:.5px solid var(--border)">
          <button class="btn" id="mremove" style="display:none;margin-right:auto;border-color:var(--text-danger);color:var(--text-danger)" onclick="RB.remove()"><i class="ti ti-trash"></i> Remove</button>
          <button class="btn" onclick="RB.close()">Cancel</button>
          <button class="btn" id="msave" style="border-color:var(--text-success);color:var(--text-success)" onclick="RB.save()"><i class="ti ti-check"></i> Save</button>
        </div>
      </div>
    </div>
  </div>
</div>
<script>
const RB=(()=>{
 let BOARD=[],CREW=[],CFG={critical_days:14,due_days:30},manualOrder=null,cur=null,drag=null,PORTS=[],_CHG=false;
 const $=id=>document.getElementById(id);
 const shipName=k=>String(k||"").split("|")[1]||k;
 const MON=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
 const fmtDate=d=>{if(!d)return"";const p=d.split("-");return MON[(+p[1])-1]+" "+(+p[2])+" "+p[0];};
 const CONF={derived:["var(--bg-success)","var(--text-success)","derived"],provisional:["var(--bg-warning)","var(--text-warning)","provisional"],seed:["var(--bg-danger)","var(--text-danger)","seed"],override:["var(--bg-accent)","var(--text-accent)","override"],TBA:["var(--surface-1)","var(--text-muted)","TBA"]};
 const col=c=>c==="muted"?["var(--surface-1)","var(--text-muted)"]:["var(--bg-"+c+")","var(--text-"+c+")"];
 async function load(){
  try{
   const [b,c]=await Promise.all([fetch("/api/relief/board").then(r=>r.json()),fetch("/api/relief/crew").then(r=>r.json()).catch(()=>({crew:[]}))]);
   BOARD=b.board||[];CFG=b.config||CFG;CREW=(c&&c.crew)||[];$("today").textContent="· today "+(b.today||"");
  }catch(e){BOARD=[];}
  render();
  var _op=new URLSearchParams(location.search).get("open"),_aid=new URLSearchParams(location.search).get("aid");
  if(_op){var w=document.querySelector(".wrap");Array.prototype.forEach.call(w.children,function(c){if(c.id!=="modal")c.style.display="none";});document.body.style.background="transparent";var _m=document.getElementById("modal");if(_m)_m.style.background="transparent";if(BOARD.some(function(x){return x.vessel_key===_op;})){open(_op,"reliever",_aid);if(window.parent&&window.parent!==window){try{window.parent.postMessage({t:"reliefReady"},"*");}catch(e){}}}else if(window.parent&&window.parent!==window){try{window.parent.postMessage({t:"reliefClose",error:"board"},"*");}catch(e){}}}
 }
 function order(){ if(manualOrder){const extra=BOARD.filter(r=>!manualOrder.includes(r.vessel_key));return manualOrder.map(k=>BOARD.find(r=>r.vessel_key===k)).filter(Boolean).concat(extra);} return BOARD; }
 function metrics(){
  const need=BOARD.filter(r=>!r.reliever&&r.days_to_off!=null&&r.days_to_off<=CFG.due_days).length;
  const urgent=BOARD.filter(r=>!r.reliever&&r.days_to_off!=null&&r.days_to_off<=CFG.critical_days).length;
  const set=BOARD.filter(r=>r.reliever).length;
  $("metrics").innerHTML='<div class="metric"><span class="mn" style="color:var(--text-warning)">'+need+'</span> need a reliever</div><div class="metric"><span class="mn" style="color:var(--text-danger)">'+urgent+'</span> urgent (≤'+mdN(CFG.critical_days)+')</div><div class="metric"><span class="mn" style="color:var(--text-success)">'+set+'</span> handover set</div>';
  $("reset").style.display=manualOrder?"inline-flex":"none";
 }
 function cityLine(o,which){const city=which==="on"?o.on_city:o.off_city;const conf=which==="on"?o.on_conf:o.off_conf;const c=CONF[conf]||CONF.TBA;return '<span class="dot" style="background:'+c[1]+'"></span>'+(city?rEsc(city):"— no coverage —");}
 function tagStrip(t){if(!t)return"";const on=Object.keys(t).filter(k=>t[k]);if(!on.length)return"";const lbl={eccr:"ECCR",air:"AIR",hotel:"HOTEL",on_date_conf:"ON DATE",off_date_conf:"OFF DATE"};return '<div class="tags">'+on.map(k=>'<span class="t">'+(lbl[k]||k)+'</span>').join("")+'</div>';}
 // a day count from today as months and days (16 Oct 2026: "we dont count days .. never"): 40 -> "1 mo 10 d"
 function mdN(n){n=Math.round(Number(n));if(!isFinite(n)||n<0)return "";const t=new Date(),a=Date.UTC(t.getUTCFullYear(),t.getUTCMonth(),t.getUTCDate()),b=new Date(a+n*864e5),A=new Date(a);let m=(b.getUTCFullYear()-A.getUTCFullYear())*12+(b.getUTCMonth()-A.getUTCMonth()),d=b.getUTCDate()-A.getUTCDate();if(d<0){m--;const ad=Math.min(A.getUTCDate(),new Date(Date.UTC(A.getUTCFullYear(),A.getUTCMonth()+m+1,0)).getUTCDate());d=Math.round((b.getTime()-Date.UTC(A.getUTCFullYear(),A.getUTCMonth()+m,ad))/864e5);}return m?(m+" mo"+(d?" "+d+" d":"")):(d+" d");}
 function handTxt(r){const h=r.handover||{kind:"none"};const d=r.days_to_off;
  if(h.kind==="clean")return{c:"success",ic:"ti-arrows-left-right",t:"Clean handover"+((r.reliever&&r.reliever.on_city)?(" · "+rEsc(r.reliever.on_city)+(r.reliever.on_date?(" · "+rEsc(r.reliever.on_date)):"")):"")};
  if(h.kind==="port_mismatch")return{c:"warning",ic:"ti-alert-triangle",t:"Same day, port differs — "+rEsc(h.relieverCity||"—")+" vs "+rEsc(h.printerCity||"—")};
  if(h.kind==="gap")return{c:"warning",ic:"ti-alert-triangle",t:(h.days!=null?mdN(h.days):"?")+" gap between OFF and reliever ON"};
  if(d!=null&&d<=CFG.critical_days)return{c:"danger",ic:"ti-alert-circle",t:d<0?("Reliever needed — printer is "+mdN(-d)+" past the sign-off"):d===0?"Reliever needed — printer signs off today":("Reliever needed — printer signs off in "+mdN(d))};
  if(d!=null&&d<=CFG.due_days)return{c:"warning",ic:"ti-clock",t:"Reliever due — printer signs off in "+mdN(d)};
  return{c:"muted",ic:"ti-circle-dashed",t:d!=null?("Slot open — printer signs off in "+mdN(d)):"Slot open"};}
 function render(){
  metrics();
  if(!BOARD.length){$("board").innerHTML='<div class="empty">No ships yet.</div>';return;}
  $("board").innerHTML=order().map(r=>{
   const p=r.printer,rel=r.reliever,d=r.days_to_off;
   const bc=d==null?"muted":d<=CFG.critical_days?"danger":d<=CFG.due_days?"warning":"muted",bcol=col(bc);
   let printer="";
   if(p){printer='<div class="card printer" onclick="RB.open(\\''+r.vessel_key+'\\',\\'printer\\')">'+(d!=null?'<span class="badge" style="background:'+bcol[0]+';color:'+bcol[1]+'">OFF in '+mdN(d)+'</span>':'')+'<div style="font-size:15px;font-weight:600;padding-right:64px">'+rEsc(p.crew_name||"—")+' <span style="font-size:11px;color:var(--text-accent)">PS</span></div><div class="line"><span class="dot" style="background:var(--text-success)"></span>On board</div><div class="line">'+cityLine(p,"off")+' · OFF '+(p.off_date||"TBA")+'</div>'+tagStrip(p.tags)+'</div>';}
   let reliever;
   if(rel){reliever='<div class="card relief" draggable="true" ondragstart="RB.cds(event,\\''+r.vessel_key+'\\',\\'reliever\\')" ondragend="RB.cde(event)" onclick="RB.open(\\''+r.vessel_key+'\\',\\'reliever\\')"><div style="font-size:14px;font-weight:600">'+rEsc(rel.crew_name||"—")+' <span style="font-size:11px;color:var(--text-accent)">reliever</span></div><div class="line"><span class="dot" style="background:var(--text-accent)"></span>Signs on'+(rel.auto_on?' <span style="color:var(--text-muted)">(follows printer)</span>':'')+'</div><div class="line">'+cityLine(rel,"on")+' · ON '+(rel.on_date||"TBA")+'</div>'+tagStrip(rel.tags)+'</div>';}
   else{reliever='<div class="card ghost'+(bc==='danger'?' crit':bc==='warning'?' due':'')+'" onclick="RB.open(\\''+r.vessel_key+'\\',\\'reliever\\')"><div style="font-size:13px;font-weight:500"><i class="ti ti-plus"></i> Add reliever</div><div style="font-size:11px;opacity:.8;margin-top:2px">empty slot · drop a card to fill</div></div>';}
   const ht=handTxt(r),hc=col(ht.c);
   return '<div class="ship" data-key="'+r.vessel_key+'" ondragover="RB.sov(event,\\''+r.vessel_key+'\\')" ondragleave="RB.sl(event)" ondrop="RB.sd(event,\\''+r.vessel_key+'\\')"><h3><span class="grip" draggable="true" title="Drag to reorder" ondragstart="RB.rs(event,\\''+r.vessel_key+'\\')" ondragend="RB.re(event)">⠿</span>'+shipName(r.vessel_key)+'</h3><div class="row">'+printer+reliever+'</div><div class="hand" style="background:'+hc[0]+';color:'+hc[1]+'"><i class="ti '+ht.ic+'"></i>'+ht.t+'</div></div>';
  }).join("");
 }
 function cds(e,k,role){drag={kind:"card",key:k,role};e.currentTarget.classList.add("cdrag");e.stopPropagation();}
 function cde(e){e.currentTarget.classList.remove("cdrag");document.querySelectorAll(".over").forEach(x=>x.classList.remove("over"));}
 function rs(e,k){drag={kind:"reorder",key:k};const b=e.currentTarget.closest(".ship");if(b)b.classList.add("drag");e.stopPropagation();}
 function re(e){document.querySelectorAll(".drag,.over").forEach(x=>x.classList.remove("drag","over"));}
 function sov(e,k){if(!drag)return;e.preventDefault();if(drag.key!==k)e.currentTarget.classList.add("over");}
 function sl(e){e.currentTarget.classList.remove("over");}
 async function sd(e,target){if(!drag)return;e.preventDefault();document.querySelectorAll(".over").forEach(x=>x.classList.remove("over"));
  if(drag.kind==="reorder"){reorder(drag.key,target);}else if(drag.kind==="card"){await reassign(drag.key,drag.role,target);}
  drag=null;}
 function reorder(from,to){const base=order().map(r=>r.vessel_key);const fi=base.indexOf(from),ti=base.indexOf(to);base.splice(fi,1);base.splice(ti,0,from);manualOrder=base;render();}
 function resetSort(){manualOrder=null;render();}
 async function reassign(fromKey,role,toKey){
  if(fromKey===toKey||role!=="reliever")return;
  const row=BOARD.find(r=>r.vessel_key===fromKey);const node=row&&row.reliever;if(!node)return;
  const target=BOARD.find(r=>r.vessel_key===toKey);if(target&&target.reliever){alert(shipName(toKey)+" already has a reliever.");return;}
  await post({id:node.id,vessel_name:shipName(toKey)});await load();
 }
 // ---- turnaround-port picker (minimalist: flat, CITY · date, nearest ~8) ----
 async function fetchPorts(ship){try{const r=await fetch("/api/relief/ports?ship="+encodeURIComponent(ship));const j=await r.json();PORTS=(j&&j.ports)||[];}catch(e){PORTS=[];}}
 function taPorts(){return (PORTS||[]).filter(p=>Number(p.is_turnaround)===1&&Number(p.is_sea)!==1&&p.port_name).slice().sort((a,b)=>a.berth_date<b.berth_date?-1:a.berth_date>b.berth_date?1:0);}
 // Names and ports from TDG files and manual entry are text, never markup (8 Oct 2026).
 function rEsc(v){return String(v==null?"":v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");}
 // Month-end clamped (16 Oct 2026): setUTCMonth overflowed, so a printer off Jul 31 gave the earmark a SAVED sign-off of
 // Mar 3 where the server (addMonthsISO / plusMonths) says Feb 28 — 1–3 days off on every 29th–31st into a shorter month.
 function addMonths(d,n){if(!d)return"";const p=String(d).slice(0,10).split("-");const y=+p[0],m0=+p[1]-1+n,dd=+p[2];const t=new Date(Date.UTC(y,m0,1));const last=new Date(Date.UTC(t.getUTCFullYear(),t.getUTCMonth()+1,0)).getUTCDate();t.setUTCDate(Math.min(dd,last));return t.toISOString().slice(0,10);}
 function brandOf(ship){const row=BOARD.find(r=>shipName(r.vessel_key)===ship);return row?String(row.vessel_key).split("|")[0]:"";}
 function minMonths(){const b=brandOf($("mship")?$("mship").value:shipName(cur&&cur.key));return /azamara/i.test(b)?5:7;} // a contract is SEVEN months, five on Azamara (Miguel, 7 Oct 2026) — the board's own length; 6 here until 8 Oct
 function portOpts(list,selDate,lead){let h=lead;for(const p of list){h+='<option value="'+p.berth_date+'"'+(p.berth_date===selDate?' selected':'')+'>'+p.port_name+' · '+fmtDate(p.berth_date)+'</option>';}h+='<option value="__c">Custom date…</option>';return h;}
 function buildDates(node,role,ro){const el=$("mdates");
  if(ro){
   const isAz=String(cur.key).split("|")[0]==="Azamara";
   const ta=taPorts();
   const tp=date=>date?ta.find(p=>p.berth_date===date):null;
   const on=tp(node.on_date),off=tp(node.off_date);
   const onTxt=(on?on.port_name:(node.on_city||"— no port —"))+" · "+(node.on_date?fmtDate(node.on_date):"TBA");
   const offTxt=(off?off.port_name:(node.off_city||"— no port —"))+" · "+(node.off_date?fmtDate(node.off_date):"TBA");
   const leg=(cap,txt)=>'<div style="flex:1;min-width:0"><div style="font-size:11px;color:var(--text-muted);margin-bottom:4px">'+cap+'</div><div style="background:var(--surface-1);border-radius:10px;padding:10px 12px;font-size:13.5px;font-weight:500;line-height:1.4">'+txt+'</div></div>';
   var offBlock;
   if(isAz){
    var opts='<option value="__auto" selected>↳ auto · 5-month projection ('+(node.off_date?fmtDate(node.off_date):"TBA")+')</option>';
    for(var qi=0;qi<ta.length;qi++){opts+='<option value="'+ta[qi].berth_date+'">'+ta[qi].port_name+' · '+fmtDate(ta[qi].berth_date)+'</option>';}
    offBlock='<div style="flex:1;min-width:0"><div style="font-size:11px;color:var(--text-muted);margin-bottom:4px">Sign-off · Azamara (adjustable)</div><select id="pazoff" onchange="RB.azTouch()">'+opts+'</select></div>';
   }else{
    offBlock=leg("Sign-off"+(off?" · turnaround":""),offTxt);
   }
   el.innerHTML='<div class="lbl">Ship</div><div style="font-size:15px;font-weight:600">'+shipName(cur.key)+' <span style="font-size:11px;color:var(--text-accent);font-weight:600">PS</span></div>'
    +'<div class="lbl" style="margin-top:16px">Rotation</div>'
    +'<div style="display:flex;align-items:center;gap:10px">'+leg("Sign-on"+(on?" · turnaround":""),onTxt)+'<div style="color:var(--text-muted);flex:0 0 auto"><i class="ti ti-arrow-right"></i></div>'+offBlock+'</div>';
   return;
  }
  var pd=cur.printerOff&&cur.printerOff.date;
  var onDate=(node&&node.on_date&&!node.auto_on)?node.on_date:(pd||"");
  var offDate=(node&&node.off_date)||(pd?addMonths(pd,minMonths()):"");
  el.innerHTML='<div style="display:flex;gap:14px">'
   +'<div style="flex:1"><div class="lbl">Sign-on date</div><input type="date" id="mon-date" value="'+onDate+'" onchange="RB.derive(this.id)"><div class="derive" id="mon-city">Pick a date to derive the city</div></div>'
   +'<div style="flex:1"><div class="lbl">Sign-off date</div><input type="date" id="moff-date" value="'+offDate+'" onchange="RB.derive(this.id)"><div class="derive" id="moff-city">Pick a date to derive the city</div></div>'
   +'</div>';
  derive("on");derive("off");
 }
 function rebuildOff(preselect){
  const ta=taPorts();
  const base=dateVal("on")||(cur&&cur.printerOff&&cur.printerOff.date)||"";
  const target=base?addMonths(base,minMonths()):"";
  const list=(target?ta.filter(p=>p.berth_date>=target):ta).slice(0,8);
  const sel=$("moff-sel"),cust=$("moff-cust");if(!sel)return;
  let want=(preselect!==undefined)?preselect:(sel.value==="__c"?cust.value:sel.value);want=want||"";
  const inList=list.some(p=>p.berth_date===want);
  sel.innerHTML=portOpts(list,inList?want:"",'<option value="">— pick a turnaround —</option>');
  if(want&&!inList){sel.value="__c";cust.value=want;cust.style.display="block";}
  else{cust.style.display="none";sel.value=inList?want:(list[0]?list[0].berth_date:"");}
 }
 function onSel(which){const sel=$(which==="on"?"mon-sel":"moff-sel");const cust=$(which==="on"?"mon-cust":"moff-cust");
  if(sel.value==="__c"){cust.style.display="block";cust.focus();}else{cust.style.display="none";}
  if(which==="on")rebuildOff();}
 function custom(which){const sel=$(which==="on"?"mon-sel":"moff-sel");sel.value="__c";onSel(which);}
 function dateVal(which){var el=$(which==="on"?"mon-date":"moff-date");return el?(el.value||""):"";}
 async function shipChange(){const s=$("mship").value;await fetchPorts(s);
  const row=BOARD.find(r=>shipName(r.vessel_key)===s);const pr=row&&row.printer;
  cur.printerOff=(cur.role==="reliever"&&pr)?{city:pr.off_city,conf:pr.off_conf,date:pr.off_date}:null;
  buildDates(null,cur.role,false);}
 // The one a NEW earmark relieves (8 Oct 2026, the chain): the earmark with the latest sign-off on the ship, else the
 // reliever who joined, else the printer — the same rule the board's list and the one-tap card use.
 // An earmark without a sign-off holds the seat for a contract (sign-on + 7 months, Azamara 5), as on the board.
 function lastInChain(row){var best=null,n=/azamara/i.test(String(row.vessel_key||""))?5:7;(row.relievers||[]).forEach(function(x){if(x&&x.visit)return;var r=(x&&!x.off_date&&x.on_date)?Object.assign({},x,{off_date:addMonths(x.on_date,n)}):x;if(r&&r.off_date&&(!best||r.off_date>best.off_date))best=r;});
  var p=row.printer;if(best&&(!p||!p.off_date||best.off_date>=p.off_date))return best;return (row.reliever&&row.reliever.aboard)?row.reliever:p;}
 async function open(key,role,aid){const row=BOARD.find(r=>r.vessel_key===key);
  // Opened from a Keyman card: THAT card's projection (by assignment id), never the one the board picks as reliever (5 Oct 2026).
  // aid "new" (8 Oct 2026): the Keyman board's Add earmark slot on a ship whose last earmark has already joined —
  // a NEW earmark after them, relieving the one who joined (never an edit of their card).
  const fresh=aid==="new";
  const node=fresh?null:((aid&&row&&row.relievers&&row.relievers.find(function(x){return x.id===aid;}))||(row?row[role]:null));const printer=fresh&&row?lastInChain(row):(row?row.printer:null);
  const ro=!!(node&&String(node.id||"").startsWith("leg:"));
  cur={key,role,id:node?node.id:null,isNew:!node,readonly:ro,crewName:node?node.crew_name:null,printerOff:(role==="reliever"&&printer)?{city:printer.off_city,conf:printer.off_conf,date:printer.off_date}:null,tags:node?Object.assign({},node.tags):{eccr:false,air:false,hotel:false,on_date_conf:false,off_date_conf:false}};
  $("mtitle").textContent=ro?(node.crew_name||"Keyman"):((node?"Edit ":"New ")+(role==="reliever"?"reliever":"contract"));
  $("msub").textContent=ro?"Rotation from the Keyman board · confirmations editable here":((node?(node.id||""):shipName(key)+" · unassigned")+(role==="reliever"?" · reliever":" · printer"));
  $("msave").style.display="inline-block";
  var _rm=$("mremove");if(_rm)_rm.style.display=(node&&!ro&&role==="reliever")?"inline-block":"none";
  const banner=$("mbanner");
  if(role==="reliever"&&printer){banner.style.cssText="display:block;background:var(--bg-accent);border-radius:var(--radius);padding:10px 12px;margin:8px 0;font-size:13px";banner.innerHTML='<b style="color:var(--text-accent)"><i class="ti ti-arrows-left-right"></i> Relieving '+rEsc(printer.crew_name||"—")+'</b><div style="color:var(--text-secondary);margin-top:3px">Printer OFF · '+rEsc(printer.off_city||"—")+' · '+rEsc(printer.off_date||"TBA")+'</div><button class="match" onclick="RB.matchHandover()"><i class="ti ti-wand"></i> Match handover</button>';}else banner.style.display="none";
  // WHO CAN TAKE THE SEAT (8 Oct 2026, earmark_bench.js): a new reliever opens with everyone available for this ship,
  // most rested on the earmark's start date first; the search below stays for anyone else.
  if(!node&&role==="reliever"&&printer)loadBench(shipName(key));else{var _mb=$("mbench");if(_mb){_mb.style.display="none";_mb.innerHTML="";}}
  docBlock(node&&node.docs?node.docs:null);
  if(node){$("mcrew").style.display="none";$("mdrop").style.display="none";$("mpicked").style.display="flex";$("mpicked").innerHTML='<b>'+rEsc(node.crew_name||"—")+'</b>';cur.crew_id=null;}
  else{$("mcrew").style.display="block";$("mcrew").value="";$("mpicked").style.display="none";}
  const ships=[...new Set(BOARD.map(r=>shipName(r.vessel_key)))];$("mship").innerHTML=ships.map(s=>'<option'+(s===shipName(key)?" selected":"")+'>'+s+'</option>').join("")||'<option>'+shipName(key)+'</option>';
  $("mdates").innerHTML="";togs();cur.sent=node?Object.assign({},node.workflow||{}):{};workflow();
  $("mcrew").previousElementSibling.style.display=ro?"none":"";
  $("mship").previousElementSibling.style.display=ro?"none":"";$("mship").style.display=ro?"none":"";
  $("mtogs").previousElementSibling.style.display="";$("mtogs").style.display="";if($("mreq"))$("mreq").style.display=(!node&&!ro)?"":"none";if($("mshiphelp"))$("mshiphelp").style.display=ro?"none":"";
  if(ro){$("mcrew").style.display="none";$("mdrop").style.display="none";$("mpicked").style.display="none";}
  $("modal").classList.add("show");
  await fetchPorts(shipName(key));buildDates(node,role,ro);cur.azTouched=false;loadComments();
 }
 var WCOLS=["instructions_sent_at","signoff_link_sent_at","review_invite_sent_at"];
 var WKEYS=["instructions","link","review"];
 var WLBL=["Send instructions","Send sign-off link","Send review invite"];
 function workflow(){var el=$("mwork"),lbl=$("mworklbl");if(!el)return;if(cur.readonly){el.style.display="none";if(lbl)lbl.style.display="none";return;}el.style.display="";if(lbl)lbl.style.display="";if(!cur.id){el.innerHTML='<div class="wrow"><span style="color:var(--text-muted)">Save the reliever first to enable sign-off steps</span></div>';return;}var h="";for(var i=0;i<3;i++){var done=cur.sent&&cur.sent[WKEYS[i]];h+='<div class="wrow"><span>'+WLBL[i]+'</span>'+(done?'<span class="sent ok"><i class="ti ti-check"></i> sent</span>':'<button class="btn wbtn" onclick="RB.mark('+i+')">Mark sent</button>')+'</div>';}el.innerHTML=h;}
 async function mark(i){if(!cur.id)return;var now=new Date().toISOString();var payload={id:cur.id};payload[WCOLS[i]]=now;var r=await post(payload);if(r&&r.ok){cur.sent=cur.sent||{};cur.sent[WKEYS[i]]=true;workflow();}else{alert("Could not mark sent"+(r&&r.error?": "+r.error:""));}}
 function nearestPort(d){var best=null,bd=1e18,t=new Date(d).getTime();for(var i=0;i<(PORTS||[]).length;i++){var p=PORTS[i];if(!p.port_name||!p.berth_date)continue;var diff=Math.abs(new Date(p.berth_date).getTime()-t);if(diff<bd){bd=diff;best=p;}}return best;}
 function derive(w){var which=(w==="mon-date"||w==="on")?"on":"off";var inp=$(which==="on"?"mon-date":"moff-date"),box=$(which==="on"?"mon-city":"moff-city");if(!inp||!box)return;var d=inp.value;if(!d){box.textContent="Pick a date to derive the city";box.style.color="var(--text-muted)";return;}box.style.color="";var hit=null;for(var i=0;i<(PORTS||[]).length;i++){if(PORTS[i].berth_date===d&&PORTS[i].port_name){hit=PORTS[i];break;}}if(hit){var ta=Number(hit.is_turnaround)===1;box.innerHTML='<span class="dot" style="background:'+(ta?"var(--text-success)":"var(--text-warning)")+'"></span>'+hit.port_name+(ta?" · turnaround":" · not a turnaround port");}else{var n=nearestPort(d);if(DOCS_LAST)docBlock(DOCS_LAST);box.innerHTML=n?('<span class="dot" style="background:var(--text-warning)"></span>~ '+n.port_name+" · nearest ("+fmtDate(n.berth_date)+")"):'<span class="dot" style="background:var(--text-muted)"></span>— no coverage —';}}
 function matchHandover(){if(!(cur&&cur.printerOff&&cur.printerOff.date))return;var on=$("mon-date");if(on){on.value=cur.printerOff.date;derive("on");}var off=$("moff-date");if(off){off.value=addMonths(cur.printerOff.date,minMonths());derive("off");}}
 async function loadComments(){var el=$("mcmts");if(!el)return;if(!cur.id){el.innerHTML='<div style="font-size:12px;color:var(--text-muted)">Save first to add comments</div>';return;}try{var r=await fetch("/api/relief/comments?assignment_id="+encodeURIComponent(cur.id));var j=await r.json();renderComments((j&&j.comments)||[]);}catch(e){el.innerHTML="";}}
 function renderComments(list){var el=$("mcmts");if(!el)return;if(!list.length){el.innerHTML='<div style="font-size:12px;color:var(--text-muted)">No comments yet</div>';return;}var h="";for(var i=0;i<list.length;i++){var c=list[i];h+='<div class="cmt">'+String(c.body||"").replace(/</g,"&lt;")+'<div class="cmeta">'+fmtDate(String(c.created_at||"").slice(0,10))+'</div></div>';}el.innerHTML=h;}
 async function addComment(){var inp=$("mcmt");if(!inp||!inp.value.trim())return;if(!cur.id){alert("Save the reliever first.");return;}try{var r=await fetch("/api/relief/comment",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({assignment_id:cur.id,vessel_key:cur.key,body:inp.value.trim()})});var j=await r.json();if(j&&j.ok){inp.value="";loadComments();}else alert("Post failed");}catch(e){alert("network");}}
 function togs(){const lbl={eccr:"ECCR",air:"AIR",hotel:"HOTEL",on_date_conf:"ON DATE",off_date_conf:"OFF DATE"};$("mtogs").innerHTML=Object.keys(cur.tags).map(k=>'<span class="tog '+(cur.tags[k]?"on":"")+'" onclick="RB.tog(\\''+k+'\\')"><span class="sw '+(cur.tags[k]?"on":"")+'"></span>'+lbl[k]+'</span>').join("");}
 function tog(k){if(cur.readonly)return;cur.tags[k]=!cur.tags[k];togs();}
 // Picker rows carry status · current ship · open projections · document standing (plan v5, phase 5).
 function pickMeta(c){var m=[c.status||"",c.vessel?("on "+c.vessel):"",c.planned?("planned: "+c.planned):""].filter(Boolean).join(" · ");var d=c.docs?('<span style="color:'+(c.docs.worst==="expiring"?"var(--text-warning)":"var(--text-danger)")+';font-weight:600">'+(m?" · ":"")+c.docs.label+'</span>'):"";return (m||d)?('<div style="font-size:11px;color:var(--text-muted);margin-top:1px">'+m+d+'</div>'):"";}
 // THE DOCUMENTS AS TAGS (Miguel, 8 Oct 2026): before the comments, every document — expired red, lapsing within 30
 // days amber, the rest green, a required one with no date grey. Drawn for the card's seafarer, or the one Rita picks.
 const DOCL=[["Medical","med_exp",true],["Seaman's Book","sirb_exp",true],["Passport","pp_exp",true],["US C1/D Visa","usv_exp",true],["Schengen","sch_exp",false]];
 let DOCS_LAST=null;
 function docBlock(d){const el=$("mdocs");if(!el)return;DOCS_LAST=d||null;if(!d){el.innerHTML="";return;}const today=new Date().toISOString().slice(0,10);const son=dateVal("on")||"",soff=dateVal("off")||"";const in30=(()=>{const t=new Date(today+"T00:00:00Z");t.setUTCDate(t.getUTCDate()+30);return t.toISOString().slice(0,10);})();
  const bad=[],due=[],lap=[],ok=[];for(const [lab,f,req] of DOCL){const v=d[f]?String(d[f]).slice(0,10):null;const tag=(cls,txt)=>'<span class="dtag '+cls+'">'+lab.toUpperCase()+' · '+txt+'</span>';if(!v){if(req)bad.push(tag("mis","NO DATE"));continue;}if(v<today||(son&&v<son))bad.push(tag("bad",fmtDate(v)));else if(v<=in30)due.push(tag("due",fmtDate(v)));else if(soff&&v<soff)lap.push(tag("due",fmtDate(v)));else ok.push(tag("ok",fmtDate(v)));}
  const row=(k,arr)=>arr.length?'<div class="drow"><span class="dk">'+k+'</span><span class="dv">'+arr.join("")+'</span></div>':"";
  el.innerHTML='<div class="lbl">Documents<span style="color:var(--text-muted);text-transform:none;letter-spacing:0;font-weight:400"> — '+ok.length+' of '+(bad.length+due.length+lap.length+ok.length)+' valid</span></div><div class="dblk">'+row("Expired",bad)+row("Within 1 month",due)+row("Lapses during this contract",lap)+row("Valid",ok)+'</div>';}
 let BENCH=null,BTAB="ready";
 const spanMD=(a,b)=>{if(!a||!b)return"";let y0=+a.slice(0,4),m0=+a.slice(5,7),d0=+a.slice(8,10),y1=+b.slice(0,4),m1=+b.slice(5,7),d1=+b.slice(8,10);let m=(y1-y0)*12+(m1-m0);let d=d1-d0;if(d<0){m--;d+=new Date(Date.UTC(y1,m1-1,0)).getUTCDate();}return (m?m+" mo ":"")+(d||!m?d+" d":"").trim();};
 async function loadBench(ship){const box=$("mbench");if(!box)return;box.style.display="block";box.innerHTML='<div class="mb"><div class="mbe">Finding who can take the seat…</div></div>';
  try{BENCH=await fetch("/api/rotation/bench?ship="+encodeURIComponent(ship)).then(r=>r.json());}catch(e){BENCH={ok:false};}
  if(!BENCH||!BENCH.ok){box.innerHTML='<div class="mb"><div class="mbe">No list for this ship yet — search below.</div></div>';return;}
  BTAB="ready";drawBench();}
 function benchTab(t){BTAB=t;drawBench();}
 function drawBench(){const box=$("mbench");if(!box||!BENCH||!BENCH.ok)return;const B=BENCH;const all=(B.ready||[]).map(r=>Object.assign({},r,{out:false})).concat(BTAB==="all"?(B.outside||[]).map(r=>Object.assign({},r,{out:true})):[]);
  const docs=r=>(r.docs||[]).map(d=>d.doc+(d.when==="missing"?" missing":" "+fmtDate(d.exp))).join(", ");
  const rows=all.map(r=>{const c=CREW.find(x=>x.agency_id===r.sc);const pct=Math.max(4,Math.min(100,Math.round((r.days-42)/140*100)));const from=r.aboardShip?("Off "+rEsc(r.aboardShip)+" "+fmtDate(r.homeFrom)):("Home since "+fmtDate(r.homeFrom)+(r.lastShip?" · "+rEsc(r.lastShip):""));const w=docs(r);
   return '<div class="mbr'+(r.out?" out":"")+'"><div class="mbn"><b>'+rEsc(r.name||r.sc)+'</b><span>'+from+(r.out?" · over 6 months home":"")+(w?'<em> · '+w+'</em>':"")+'</span></div><div class="mbh'+(r.out?" out":"")+'">'+spanMD(r.homeFrom,B.date)+'<i><b style="width:'+pct+'%"></b></i></div>'+(c?'<button type="button" class="mbp" onclick="RB.pick(\\''+rEsc(c.id)+'\\')">Earmark</button>':'')+'</div>';}).join("");
  box.innerHTML='<div class="mb"><div class="mbt"><button type="button" class="'+(BTAB==="ready"?"on":"")+'" onclick="RB.benchTab(\\'ready\\')">Most rested · '+(B.ready||[]).length+'</button><button type="button" class="'+(BTAB==="all"?"on":"")+'" onclick="RB.benchTab(\\'all\\')">Everyone available · '+((B.ready||[]).length+(B.outside||[]).length)+'</button></div><div class="mbl">'+(rows||'<div class="mbe">Nobody is home 6 weeks to 6 months by '+fmtDate(B.date)+' — search below.</div>')+'</div><div class="mbe" style="padding:6px 2px 0">Earmark runs '+fmtDate(B.date)+' → '+fmtDate(B.signOff)+' · the bar is time home on that day, 6 weeks to 6 months.</div></div>';}
 function filter(){const q=$("mcrew").value.toLowerCase();const hits=CREW.filter(c=>(c.name||"").toLowerCase().includes(q)).slice(0,20);$("mdrop").innerHTML=hits.map(c=>'<div class="opt" onclick="RB.pick(\\''+rEsc(c.id)+'\\')">'+rEsc(c.name||c.id)+pickMeta(c)+'</div>').join("")||'<div class="opt" style="color:var(--text-muted)">no match</div>';$("mdrop").style.display="block";}
 function pick(id,name){var c=CREW.find(function(x){return x.id===id;});name=(c&&c.name)||name||id;/* the name is looked up, never carried through onclick, and drawn as text (bug hunt 14 Dec 2026) */if(c&&c.planned&&!confirm(name+" already has a projection on "+c.planned+".\\n\\nPlan them here as well?"))return;cur.crew_id=id;if($("mreq"))$("mreq").style.display="none";var _mb=$("mbench");if(_mb){_mb.style.display="none";}docBlock(c?{med_exp:c.med_exp,sirb_exp:c.sirb_exp,pp_exp:c.pp_exp,usv_exp:c.usv_exp,sch_exp:c.sch_exp}:null);$("mcrew").style.display="none";$("mdrop").style.display="none";$("mpicked").style.display="flex";$("mpicked").innerHTML='<b>'+rEsc(name)+'</b>'+(c?pickMeta(c):"");}
 function close(){$("modal").classList.remove("show");if(window.parent&&window.parent!==window){try{window.parent.postMessage({t:"reliefClose",changed:_CHG},"*");}catch(e){}}}
 function azTouch(){cur.azTouched=true;}
 // One save at a time (13 Oct 2026: two quick taps inserted the same earmark twice). Embedded in the board, the panel
 // closes and the board re-renders: it no longer reloads its own data on the way out.
 async function save(){
  if(save._busy)return;save._busy=1;const sb=$("msave");if(sb)sb.disabled=true;
  try{await save1();}finally{save._busy=0;if(sb)sb.disabled=false;}
 }
 const reloadIfOwnPage=async()=>{if(window.parent===window)await load();};
 async function save1(){
  if(cur.readonly){
   const fl={vessel_key:cur.key,crew_name:cur.crewName||"",eccr:cur.tags.eccr?1:0,air:cur.tags.air?1:0,hotel:cur.tags.hotel?1:0,on_date_conf:cur.tags.on_date_conf?1:0,off_date_conf:cur.tags.off_date_conf?1:0};
   var pa=$("pazoff");if(pa&&cur.azTouched){fl.override_off_date=(pa.value==="__auto"?"":pa.value);}
   try{const r=await fetch("/api/relief/leg-flags",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(fl)});const j=await r.json();if(j&&j.ok){_CHG=true;close();await reloadIfOwnPage();}else{alert("Save failed");}}catch(e){alert("network");}
   return;
  }
  const payload={sign_on:dateVal("on")||null,planned_sign_off:dateVal("off")||null,
   eccr:cur.tags.eccr?1:0,air:cur.tags.air?1:0,hotel:cur.tags.hotel?1:0,on_date_conf:cur.tags.on_date_conf?1:0,off_date_conf:cur.tags.off_date_conf?1:0};
  if(cur.id){payload.id=cur.id;}
  else{if(!cur.crew_id){alert("Pick a crew member first.");return;}payload.crew_id=cur.crew_id;payload.role=cur.role;payload.vessel_name=$("mship").value;}
  const res=await post(payload);
  if(res&&res.ok){_CHG=true;close();await reloadIfOwnPage();}else{alert("Save rejected: "+(res&&(res.error||(res.rejected||[]).join(","))||"error"));}
 }
 async function post(payload){try{const r=await fetch("/api/relief/save",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});return await r.json();}catch(e){return{ok:false,error:"network"};}}
 async function remove(){
  if(!cur||!cur.id||cur.readonly||cur.role!=="reliever")return;
  if(!confirm("Remove "+(cur.crewName||"this reliever")+" from "+shipName(cur.key)+"? This clears the assignment card."))return;
  try{const r=await fetch("/api/relief/remove",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({id:cur.id})});const j=await r.json();if(j&&j.ok){_CHG=true;close();await reloadIfOwnPage();}else{alert("Remove failed: "+((j&&j.error)||"error"));}}catch(e){alert("network");}
 }
 document.addEventListener("keydown",e=>{if(e.key==="Escape")close();});
 document.getElementById("modal").addEventListener("click",close);
 load();
 return {open,close,save,azTouch,filter,pick,tog,resetSort,cds,cde,rs,re,sov,sl,sd,shipChange,onSel,custom,rebuildOff,derive,matchHandover,mark,addComment,remove,benchTab};
})();
</script></body></html>`;
