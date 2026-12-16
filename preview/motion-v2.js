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
// stacked fan: click cycles top card
const fan=document.querySelector('.fan');
if(fan){fan.dataset.top='1';fan.title='Click to cycle';const hint=document.createElement('p');hint.className='fan-hint';hint.textContent='tap stack to cycle';fan.after(hint);
  fan.addEventListener('click',()=>{fan.dataset.top=String((+fan.dataset.top+1)%3);
    fan.querySelectorAll('.fan-card').forEach((c,i)=>{c.style.zIndex=i===+fan.dataset.top?5:2})})}
// tab pill stretch
const tabs=document.querySelector('.tabs');
document.querySelectorAll('.tab').forEach(t=>t.addEventListener('click',()=>{tabs.dataset.active=t.dataset.tab;tabs.classList.add('travelling');setTimeout(()=>tabs.classList.remove('travelling'),380)}));
