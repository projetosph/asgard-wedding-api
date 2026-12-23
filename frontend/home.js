
const $=s=>document.querySelectorAll(s),hd=document.getElementById('hd'),pr=document.getElementById('prog'),wa=document.getElementById('wa'),hb=document.getElementById('hb');
const rm=matchMedia('(prefers-reduced-motion:reduce)').matches;
let tk=false;function upd(){const y=scrollY,h=document.documentElement.scrollHeight-innerHeight;pr.style.width=(y/h*100)+'%';hd.classList.toggle('solid',y>60);wa.classList.toggle('show',y>300);
if(!rm){const p=Math.min(1,y/innerHeight);hb.style.transform=`rotateY(${-9+9*p}deg) rotateX(${4-4*p}deg) scale(${1+.05*p})`;$('[data-p]').forEach(e=>e.style.transform=`translateY(${y*e.dataset.p}px)`);}tk=false}
addEventListener('scroll',()=>{if(!tk){tk=true;requestAnimationFrame(upd)}},{passive:true});upd();
const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');if(e.target.querySelector('[data-n]'))count(e.target.querySelector('[data-n]'))}}),{threshold:.2});$('.rv').forEach(e=>io.observe(e));
function count(b){if(b.done)return;b.done=1;const n=+b.dataset.n,s=b.dataset.s||'',t0=performance.now();(function f(t){const k=Math.min(1,(t-t0)/1200);b.textContent=Math.round(n*(1-Math.pow(1-k,3)))+s;if(k<1)requestAnimationFrame(f)})(t0)}
const sl=[...$('.slide')],dt=[...$('.dots i')];
const so=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){const i=+e.target.dataset.i;$('.step').forEach(s=>s.classList.toggle('on',s===e.target));sl.forEach((s,k)=>s.classList.toggle('on',k===i));dt.forEach((d,k)=>d.classList.toggle('on',k===i))}}),{rootMargin:'-45% 0px -45% 0px'});$('.step').forEach(s=>so.observe(s));
