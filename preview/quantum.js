(function(){
"use strict";
var ml=window.ml_dsa65; if(!ml) return;
var $=function(id){return document.getElementById(id)};
var kp=null;
var hex=function(b){return Array.prototype.map.call(b,function(x){return x.toString(16).padStart(2,"0")}).join("")};
var t=$("qToggle"); if(!t) return;
t.onclick=function(){
 var on=t.getAttribute("aria-checked")!=="true";
 t.setAttribute("aria-checked",String(on));
 $("qLabel").textContent=on?"QUANTUM MODE ON":"QUANTUM MODE OFF";
 $("qBody").style.display=on?"":"none";
 $("genBtn").disabled=!on;$("importBtn").disabled=!on;
 $("signBtn").disabled=!on||!kp;
};
function show(seed){
 kp=ml.keygen(seed);
 $("keyOut").innerHTML='<div class="warn">Seed — back it up now, shown once. Anyone with it can authorize your smart account. Lost seed = lost account, no recovery yet:<br><span class="mono">'+hex(seed)+'</span></div>Public key: '+kp.publicKey.length+' bytes<br><span class="mono">'+hex(kp.publicKey.slice(0,32))+'…</span>';
 $("signBtn").disabled=false;
 $("qNext").textContent="Next step: deploy your ML-DSA smart account storing this public key, fund the C-address, then sign Aegis authorization payloads with this key. Proven flow: Stream #20 below. In-browser deploy/fund/action wiring is staged — the proven testnet flow runs via scripts/quantum-e2e.mjs in the repo sample; do not send real funds to an account you have not backed up.";
}
$("genBtn").onclick=function(){show(crypto.getRandomValues(new Uint8Array(32)))};
$("importBtn").onclick=function(){
 var v=$("seedIn").value.trim();
 if(!/^[0-9a-fA-F]{64}$/.test(v)){$("keyOut").textContent="Seed must be 64 hex characters.";return;}
 show(Uint8Array.from(v.match(/../g).map(function(h){return parseInt(h,16)})));
};
$("signBtn").onclick=function(){
 var payload=crypto.getRandomValues(new Uint8Array(32));
 var sig=ml.sign(payload,kp.secretKey);
 var ok=ml.verify(sig,payload,kp.publicKey);
 $("signOut").innerHTML='<div class="ok">Signed authorization payload locally.<br>Signature: '+sig.length+' bytes, verifies: '+ok+'<br><span class="mono">'+hex(sig.slice(0,32))+'…</span></div>';
};
})();
