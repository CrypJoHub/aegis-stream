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
// stacked fan: chain-linked swipe — cards are links in one chain. The centre
// card follows the finger, the next card follows it with less travel, the
// third trails behind. On release each link springs to its new slot with the
// finger's momentum handed down the chain (lead link stiffest, trailing link
// softest), critically damped: one continuous glide in the swipe direction,
// no staged delays, no pause, no overshoot, nothing leaves the stack.
const fan=document.querySelector('.fan');
if(fan){
  const cards=[...fan.querySelectorAll('.fan-card')];
  // Slot coordinate u: -1 left, 0 centre, +1 right. Transform is a pure
  // function of u, so a card can sit anywhere along the track mid-glide.
  const slotU=[-1,0,1];
  const state=new Map(cards.map((c,i)=>[c,{u:slotU[i],v:0}]));
  const paint=(card,extraTy=0,extraScale=1,opacity=1)=>{
    const {u}=state.get(card);
    const tx=-50+68*u, ty=-8*Math.max(0,1-Math.abs(u))+extraTy, rot=9*u;
    card.style.transform=`translateX(${tx}%) translateY(${ty}px) rotate(${rot}deg) scale(${extraScale})`;
    card.style.opacity=String(opacity);
  };
  let drag=null,suppressClickUntil=0,animating=false,raf=0;
  fan.dataset.top='1';
  fan.title='Swipe or tap to cycle';
  fan.tabIndex=0;
  fan.setAttribute('role','button');
  fan.setAttribute('aria-label','Stream, Escrow and DvP cards. Swipe, tap, or use arrow keys to cycle.');
  const hint=document.createElement('p');
  hint.className='fan-hint';
  hint.textContent='swipe or tap stack to cycle';
  fan.after(hint);
  const paintZ=()=>[...fan.children].forEach((c,i)=>{c.style.zIndex=(i===1?5:2)});
  paintZ();

  // Spring chain: links = [{card,target,omega}] in chain order (lead first).
  // Critically damped (zeta=1) so motion is monotonic — it decelerates into
  // the slot and never bounces back or jumps. Initial velocity is the
  // finger's, handed down the chain at decreasing strength.
  const runChain=(links,onDone)=>{
    if(reduced){links.forEach(l=>{state.get(l.card).u=l.target;state.get(l.card).v=0});onDone();return}
    animating=true;fan.classList.add('animating');
    links.forEach(l=>{l.card.style.transition='none';l.u0=state.get(l.card).u});
    let last=performance.now(),crossed=false;
    const frame=now=>{
      const dt=Math.min(32,now-last)/1000;last=now;
      let settled=true;
      for(const l of links){
        const s=state.get(l.card);
        const sub=4,h=dt/sub;
        for(let i=0;i<sub;i++){
          const a=l.omega*l.omega*(l.target-s.u)-2*l.omega*s.v;
          s.v+=a*h;s.u+=s.v*h;
        }
        if(Math.abs(l.target-s.u)>.008||Math.abs(s.v)>.06)settled=false;
        // Trailing link wraps behind the stack: dip down, shrink, fade a
        // little as it passes, so the visible flow stays in swipe direction.
        if(l.wrap){
          const p=Math.min(1,Math.max(0,(s.u-l.u0)/(l.target-l.u0||1)));
          const dip=Math.sin(Math.PI*p);
          paint(l.card,16*dip,1-.1*dip,1-.22*dip);
        }else paint(l.card);
      }
      // Incoming link passes over the swiped one as it reaches centre.
      if(!crossed&&links[1]&&Math.abs(state.get(links[1].card).u)<.45){
        crossed=true;links[1].card.style.zIndex='6';links[0].card.style.zIndex='3';
      }
      if(!settled){raf=requestAnimationFrame(frame);return}
      links.forEach(l=>{const s=state.get(l.card);s.u=l.target;s.v=0;paint(l.card)});
      animating=false;fan.classList.remove('animating');
      onDone();
    };
    raf=requestAnimationFrame(frame);
  };

  const finishCycle=step=>{
    fan.dataset.top='1';
    cards.forEach(c=>{c.style.transform='';c.style.opacity='';c.style.transition='';c.style.zIndex='';c.classList.remove('drag-top')});
    // Re-sync chain state to the new DOM order (same slots, no visual jump).
    [...fan.children].forEach((c,i)=>{const s=state.get(c);s.u=slotU[i];s.v=0});
    paintZ();
  };

  // step>0: swipe left, next card takes centre. step<0: swipe right.
  // fingerV is in u/sec, signed along u (negative = moving left).
  const cycle=(step,fingerV=0)=>{
    cancelAnimationFrame(raf);animating=false;fan.classList.remove('animating');
    const order=[...fan.children]; // [left, centre, right]
    const swiped=order[1];
    const incoming=step>0?order[2]:order[0];
    const remaining=step>0?order[0]:order[2];
    swiped.style.zIndex='5';incoming.style.zIndex='2';remaining.style.zIndex='1';
    const dir=step>0?-1:1; // direction of travel along u for lead links
    const kick=Math.abs(fingerV)>.25?fingerV:dir*.9; // tap still starts moving at once
    const link=(card,target,omega,v,wrap=false)=>{
      const s=state.get(card);
      // Cap entry velocity so a hard flick cannot overshoot the slot.
      const cap=omega*Math.abs(target-s.u);
      s.v=Math.max(-cap,Math.min(cap,v));
      return{card,target,omega,wrap};
    };
    // Rotate DOM now (cards painted inline at current positions first, so
    // nothing jumps): if the user swipes again mid-glide, the chain state
    // and DOM order already agree and the new swipe just takes over.
    order.forEach(c=>{c.style.transition='none';paint(c)});
    if(step>0)fan.appendChild(fan.firstElementChild);
    else fan.prepend(fan.lastElementChild);
    runChain([
      link(swiped,step>0?-1:1,13,kick),
      link(incoming,0,11.5,kick*.62),
      link(remaining,step>0?1:-1,10,Math.abs(fingerV)>.25?kick*.34:0,true)
    ],()=>finishCycle(step));
  };

  const settleBack=(v=0)=>{
    const order=[...fan.children];
    runChain(order.map((card,i)=>{
      const s=state.get(card);s.v=i===1?v:v*.5; // keep card momentum, glide home
      return{card,target:slotU[i],omega:12};
    }),()=>{cards.forEach(c=>{c.style.transform='';c.style.opacity='';c.style.transition='';c.classList.remove('drag-top')});paintZ()});
  };

  fan.addEventListener('pointerdown',e=>{
    if(e.pointerType==='mouse'&&e.button!==0)return;
    cancelAnimationFrame(raf);animating=false;fan.classList.remove('animating');
    drag={id:e.pointerId,startX:e.clientX,startY:e.clientY,x:e.clientX,lastX:e.clientX,lastT:performance.now(),vx:0,moved:false,
      baseU:new Map(cards.map(c=>[c,state.get(c).u]))};
    fan.setPointerCapture?.(e.pointerId);
  });

  fan.addEventListener('pointermove',e=>{
    if(!drag||e.pointerId!==drag.id)return;
    const dx=e.clientX-drag.startX,dy=e.clientY-drag.startY;
    if(!drag.moved&&Math.abs(dx)<7&&Math.abs(dy)<7)return;
    if(!drag.moved&&Math.abs(dy)>Math.abs(dx)*1.25){drag=null;return}
    const now=performance.now(),dt=Math.max(1,now-drag.lastT);
    drag.vx=drag.vx*.65+((e.clientX-drag.lastX)/dt)*.35; // smoothed px/ms
    drag.lastX=e.clientX;drag.lastT=now;drag.x=e.clientX;drag.moved=true;
    fan.classList.add('dragging');
    // Chain drag: centre link follows the finger (soft-capped so it stays
    // locked in the stack but never stops moving while the finger moves),
    // the following links are pulled along at decreasing travel.
    const pull=.62*Math.tanh(dx/140); // in slot units
    const order=[...fan.children];
    const lead=dx<0?[1,2,0]:[1,0,2]; // centre, incoming side, far side
    const follow=[1,.62,.34];
    lead.forEach((slotIdx,i)=>{
      const card=order[slotIdx],s=state.get(card);
      s.u=drag.baseU.get(card)+pull*follow[i];
      s.v=0;
      card.style.transition='none';
      paint(card);
    });
    order[1].classList.add('drag-top');
    e.preventDefault();
  });

  const finishDrag=e=>{
    if(!drag||e.pointerId!==drag.id)return;
    const dx=drag.x-drag.startX,wasMoved=drag.moved,vx=drag.vx;
    drag=null;fan.classList.remove('dragging');
    if(!wasMoved){settleBack();return}
    suppressClickUntil=performance.now()+450;
    // Hand over the CARD's velocity, not the finger's: during drag the
    // centre link follows at dpull/ddx of finger speed, so matching that
    // exact velocity at release means no lurch, no pause — one motion.
    const sech=1/Math.cosh(dx/140);
    const fingerV=Math.max(-3,Math.min(3,vx*1000*(.62/140)*sech*sech));
    if(Math.abs(dx)<=42&&Math.abs(vx)<=.35){settleBack(fingerV);return}
    const direction=(Math.abs(dx)>8?dx:vx)<0?1:-1;
    cycle(direction,fingerV);
  };
  fan.addEventListener('pointerup',finishDrag);
  fan.addEventListener('pointercancel',e=>{
    if(drag&&e.pointerId===drag.id){drag=null;fan.classList.remove('dragging');settleBack()}
  });
  fan.addEventListener('click',e=>{
    if(performance.now()<suppressClickUntil){e.preventDefault();return}
    cycle(1);
  });
  fan.addEventListener('keydown',e=>{
    if(e.key==='ArrowLeft'){e.preventDefault();cycle(1)}
    if(e.key==='ArrowRight'){e.preventDefault();cycle(-1)}
    if(e.key==='Enter'||e.key===' '){e.preventDefault();cycle(1)}
  });
}
// tab pill stretch
const tabs=document.querySelector('.tabs');
document.querySelectorAll('.tab').forEach(t=>t.addEventListener('click',()=>{tabs.dataset.active=t.dataset.tab;tabs.classList.add('travelling');setTimeout(()=>tabs.classList.remove('travelling'),380)}));
