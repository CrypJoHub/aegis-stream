window.__aegisMotion2=function(){
// Aegis icon/motion v2 applied live — sample counters/ticker removed so live chain figures are never overwritten
// Aegis ceiling v2 motion — counters, magnetic buttons, stack cycle, reveal, spotlight
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
// staggered reveal + icon draw-in
const io=new IntersectionObserver(es=>es.forEach((e,i)=>{if(e.isIntersecting){setTimeout(()=>e.target.classList.add('in','reveal'),(i%4)*90);io.unobserve(e.target)}}),{threshold:.12});
document.querySelectorAll('.card,.inner,.eco-panel').forEach(el=>{el.classList.add('rv');io.observe(el)});
// magnetic buttons
if(!reduced)document.querySelectorAll('.btn').forEach(b=>{b.addEventListener('pointermove',e=>{const r=b.getBoundingClientRect(),x=(e.clientX-r.left)/r.width-.5,y=(e.clientY-r.top)/r.height-.5;b.style.transform=`translate(${x*10}px,${y*7-2}px) scale(1.02)`});
  b.addEventListener('pointerleave',()=>b.style.transform='')});
// card spotlight
document.querySelectorAll('.inner,.eco-panel').forEach(c=>c.addEventListener('pointermove',e=>{const r=c.getBoundingClientRect();c.style.setProperty('--mx',((e.clientX-r.left)/r.width*100)+'%');c.style.setProperty('--my',((e.clientY-r.top)/r.height*100)+'%')}));
// stacked fan: chain-locked swipe (original motion, restored 2026-12-18).
// One shared progress drives every card, so the three links move as a
// single chain: each card follows the one before it into its slot with a
// slight phase lag, one after the other, fluid, no jump. The finger
// drives that same progress directly (free drag, either direction);
// release glides continuously to the next locked position (or back):
// one time-based Hermite interpolation, initial slope matched to the
// finger, final slope zero. No spring, no overshoot, no jump.
const fan=document.querySelector('.fan');const gesture=fan?.closest('.b2stackwrap')||fan;
// Two-way vertical swipe (2026-12-18): swipe up = next card, swipe
// down = previous card, exactly one card per swipe. Guard against re-binding
// when the instant router re-runs this on a reused home DOM node, which
// stacked duplicate listeners and cycled more than one card per swipe.
if(fan&&!fan.dataset.verticalSwipe){fan.dataset.verticalSwipe='1';
  const cards=[...fan.querySelectorAll('.fan-card')];
  fan.dataset.top='0';cards.forEach((c,i)=>c.style.setProperty('--sheen-delay',(i*1.1)+'s'));fan.title='Swipe up or down, or tap to cycle';fan.tabIndex=0;
  fan.setAttribute('role','button');
  fan.setAttribute('aria-label','Vault, stream and escrow cards. Swipe up or down, tap, or use up and down arrow keys to cycle.');
  const slotXY=i=>{const cs=getComputedStyle(fan),bx=parseFloat(cs.getPropertyValue('--b2x'))||26,by=parseFloat(cs.getPropertyValue('--b2y'))||102;return{x:bx*i,y:by*i}};
  let slotOrder=[...cards]; // logical order only: DOM nodes never move,
  // so sheen/icon animations and backdrop layers never restart at settle
  const order=()=>slotOrder;
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const smooth=t=>{t=clamp(t,0,1);return t*t*(3-2*t)}; // smoothstep: gentle in/out per link
  // Chain layout for a step: where each card starts, where it locks to,
  // and its link rank (0 moves first, the wrapping card trails last).
  // step +1 (swipe up): slot1->0 first, slot2->1, slot0 wraps to 2.
  // step -1 (swipe down): slot1->2 first, slot0->1, slot2 wraps to 0.
  const chainFor=step=>{
    const o=order();
    const dest=step>0?[2,0,1]:[1,2,0];       // dest slot per current index
    const rank=step>0?[2,0,1]:[1,0,2];       // phase lag per current index
    return o.map((card,i)=>({card,from:slotXY(i),to:slotXY(dest[i]),fromSlot:i,toSlot:dest[i],rank:rank[i],dir:step,wrap:dest[i]===(step>0?2:0)&&rank[i]===2}));
  };
  // Paint the whole chain at progress p (0 = locked here, 1 = locked next).
  const paintChain=(chain,p)=>{
    chain.forEach(({card,from,to,fromSlot,toSlot,wrap,dir})=>{
      const t=clamp(p,0,1);                   // every link on the same progress: one glide
      let x=from.x+(to.x-from.x)*t, y=from.y+(to.y-from.y)*t, sc=1, op=null;
      if(wrap){const arc=Math.sin(Math.PI*t);x-=dir*34*arc;y+=16*arc;sc=1-.035*arc;op=1-.38*arc;}
      // z glides with the slot (30/20/10 at rest) so stacking at glide
      // end is already the settled stacking: no flip, no pulse.
      card.style.zIndex=String(Math.round(30-10*(fromSlot+(toSlot-fromSlot)*t)));
      card.style.transition='none';
      card.style.transform=`translate3d(${x}px,${y}px,0) scale(${sc})`;
      if(op!==null)card.style.opacity=String(op);
    });
  };
  // Pin = exact glide-end paint (transform, z, opacity). DOM order is
  // never rotated: appendChild restarted the sheen/icon CSS animations
  // and recreated the backdrop-filter layers, which read as a split-
  // second pulse after every swipe. Only the logical order changes.
  const pinSlots=()=>slotOrder.forEach((c,i)=>{const p=slotXY(i);
    c.style.transition='none';c.style.opacity='1';c.style.zIndex=String(30-10*i);
    c.style.transform=`translate3d(${p.x}px,${p.y}px,0) scale(1)`;});
  const settleDOM=step=>{
    const o=order();slotOrder=step>0?[o[1],o[2],o[0]]:[o[2],o[0],o[1]];
    pinSlots();
  };
  const clearInline=()=>pinSlots();
  pinSlots();
  addEventListener('resize',()=>{if(!animating&&!drag)pinSlots()});
  let raf=0,animating=false,current=null; // current={chain,step,p} while gliding
  // Continuous glide of the shared progress to its lock. Cubic Hermite:
  // starts at the finger's own speed, eases to a dead stop at the lock,
  // monotonic throughout, so cards never jump, snap or overshoot.
  const glideTo=(chain,step,p0,v0,target,onDone)=>{
    cancelAnimationFrame(raf);
    if(reduced){paintChain(chain,target);animating=false;current=null;onDone&&onDone();return}
    const dist=Math.abs(target-p0);
    if(dist<0.001){paintChain(chain,target);animating=false;current=null;onDone&&onDone();return}
    const T=Math.max(340,1000*Math.sqrt(dist));      // slow-mo full glide ~1.0s
    const dirSign=Math.sign(target-p0);
    // initial slope (progress/ms), clamped so the curve stays monotonic
    let m0=clamp(Math.abs(v0),0.25*dist/T,2.3*dist/T)*dirSign;
    animating=true;fan.classList.add('animating');
    current={chain,step,p:p0};
    const t0=performance.now();
    const frame=now=>{
      const u=clamp((now-t0)/T,0,1),u2=u*u,u3=u2*u;
      const p=(2*u3-3*u2+1)*p0+(u3-2*u2+u)*T*m0+(-2*u3+3*u2)*target;
      current.p=p;paintChain(chain,p);
      if(u<1){raf=requestAnimationFrame(frame);return}
      paintChain(chain,target);
      animating=false;current=null;fan.classList.remove('animating');
      onDone&&onDone();
    };
    raf=requestAnimationFrame(frame);
  };
  const cycle=(step,vy=0)=>{
    if(animating||drag)return; // one card per swipe: no queue, no double
    const chain=chainFor(step);
    glideTo(chain,step,0,Math.abs(vy)/260,1,()=>settleDOM(step));
  };
  const PULL=170; // px of finger travel per step: cards track finger ~1:1
  let drag=null,suppressClickUntil=0;
  gesture.addEventListener('pointerdown',e=>{
    if(e.pointerType==='mouse'&&e.button!==0)return;
    if(drag||animating)return; // let the glide lock: one card per swipe
    drag={id:e.pointerId,startX:e.clientX,startY:e.clientY,y:e.clientY,
      axis:null,step:0,chain:null,t0:performance.now(),moved:false,
      samples:[{y:e.clientY,t:performance.now()}],base:null};
    try{gesture.setPointerCapture(e.pointerId)}catch(_){}
    if(e.pointerType!=='mouse')e.preventDefault();
  });
  gesture.addEventListener('pointermove',e=>{
    if(!drag||e.pointerId!==drag.id)return;
    const dx=e.clientX-drag.startX,dy=e.clientY-drag.startY;
    if(!drag.axis){
      if(Math.max(Math.abs(dx),Math.abs(dy))<3)return;
      // Vertical only: up/down drives the cards. A horizontal drag is
      // ignored entirely (touch-action:none, so the page never drags).
      drag.axis=Math.abs(dy)>=Math.abs(dx)*0.7?'y':'x';
      if(drag.axis==='x')return;
    }
    if(drag.axis==='x')return;
    e.preventDefault();drag.moved=true;drag.y=e.clientY;
    const now=performance.now();
    drag.samples.push({y:e.clientY,t:now});
    while(drag.samples.length>2&&now-drag.samples[0].t>120)drag.samples.shift();
    fan.classList.add('dragging');
    // Finger drives the chain progress directly, from wherever it was
    // grabbed (locked or mid-glide); soft resistance past the lock.
    let signed=-dy/PULL; // swipe up (dy<0) = +1 next, down = -1 previous
    const step=signed>=0?1:-1;
    if(step!==drag.step){drag.step=step;drag.chain=chainFor(step)}
    const p=Math.min(1,Math.abs(signed)); // never past one card
    drag.p=p;
    paintChain(drag.chain,p);
  });
  const velocity=()=>{
    if(!drag||drag.samples.length<2)return 0;
    const a=drag.samples[0],b=drag.samples[drag.samples.length-1];
    return b.t>a.t?(b.y-a.y)/(b.t-a.t):0; // px/ms
  };
  const endDrag=(e,cancelled=false)=>{
    if(!drag||e.pointerId!==drag.id)return;
    const dy=drag.y-drag.startY,vy=velocity(),wasY=drag.axis==='y',moved=drag.moved;
    const step=drag.step||1,chain=drag.chain,dragP=drag.p||0,base=drag.base;
    const quickTap=!moved&&performance.now()-drag.t0<400;
    drag=null;fan.classList.remove('dragging');
    if(!wasY){if(base){suppressClickUntil=performance.now()+450;
        glideTo(base.chain,base.step,base.p,0,1,()=>settleDOM(base.step));return}
      if(quickTap&&e.pointerType!=='mouse'){suppressClickUntil=performance.now()+450;cycle(1)}return}
    suppressClickUntil=performance.now()+450;
    const p=clamp(dragP,0,1);
    const vChain=Math.abs(vy)/PULL; // finger speed in progress/ms, glide matches it
    // Commit in the direction actually swiped: up = next, down =
    // previous. A flick only counts when it travels that same way.
    const dirStep=dy<0?1:-1;
    const flick=Math.abs(vy)>0.18&&Math.abs(dy)>8&&Math.sign(vy)===Math.sign(dy);
    const commit=!cancelled&&dirStep===step&&(p>0.16||flick);
    if(commit)glideTo(chain,step,p,vChain,1,()=>settleDOM(step));
    else glideTo(chain,step,p,vChain*0.6,0,clearInline);
  };
  gesture.addEventListener('pointerup',e=>endDrag(e));
  gesture.addEventListener('pointercancel',e=>endDrag(e,true));
  gesture.addEventListener('touchmove',e=>{if(drag)e.preventDefault()},{passive:false});
  gesture.addEventListener('click',e=>{
    if(performance.now()<suppressClickUntil){e.preventDefault();return}
    cycle(1);
  });
  fan.addEventListener('keydown',e=>{
    if(e.key==='ArrowUp'){e.preventDefault();cycle(1)}
    if(e.key==='ArrowDown'){e.preventDefault();cycle(-1)}
    if(e.key==='Enter'||e.key===' '){e.preventDefault();cycle(1)}
  });
}
// tab pill stretch
const tabs=document.querySelector('.tabs');
document.querySelectorAll('.tab').forEach(t=>t.addEventListener('click',()=>{tabs.dataset.active=t.dataset.tab;tabs.classList.add('travelling');setTimeout(()=>tabs.classList.remove('travelling'),380)}));

};
window.__aegisMotion2();
