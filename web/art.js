// Local vector icons and a procedurally drawn ribbon of audio harmonics.
const paths = {
  heart:'M12 21 3.5 12.4C-2 6.6 5.8-.2 11 5.1L12 6l1-.9c5.2-5.3 13 1.5 7.5 7.3Z',
  smile:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M8.5 9v.5m7-.5v.5M8 14q4 5 8 0',
  cap:'m2 9 10-5 10 5-10 5ZM6 11v6q6 4 12 0v-6m4-2v7',
  compass:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M16.5 7.5l-3 6-6 3 3-6Z',
  bolt:'M14 2 4 14h7l-1 8 10-12h-7Z',
  book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  pen:'m4 16 13-13q1-1 2 0l2 2q1 1 0 2L8 20l-5 1ZM15 5l4 4',

  help:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M9 9a3 3 0 1 1 5 2c-2 1-2 1.5-2 3 M12 17v.1',
  upload:'M6 18a4.5 4.5 0 0 1-.4-8.9A6.7 6.7 0 0 1 18.4 8 5.2 5.2 0 0 1 19 18 M12 21v-9m-3.5 3.5L12 12l3.5 3.5',
  wave:'M2 10v4m4-8v12m4-16v20m4-14v8m4-11v14m4-9v4',
  spark:'M10 3q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9 M19 2v6m-3-3h6m-3 12v4m-2-2h4',
  mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 10v2a7 7 0 0 0 14 0v-2 M12 19v3',
  chat:'M20 14a4 4 0 0 1-4 4H9L4 21v-4a4 4 0 0 1-2-3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z M7 10.5v.1m4-.1v.1m4-.1v.1',
  arrow:'M4 12h16m-6-6 6 6-6 6', up:'M12 20V4m-7 7 7-7 7 7',
  lock:'M5 10h14v11H5z M8 10V7a4 4 0 1 1 8 0v3 M12 15v2',
  reset:'M3 4v6h6 M3.5 10a9 9 0 1 1 1 7',
  close:'M6 6l12 12M18 6 6 18', check:'M4 12l5 5L20 6',
  stop:'M6 6h12v12H6z', play:'M7 4l12 8-12 8z', pause:'M8 5v14m8-14v14',
  volume:'M3 9h4l5-4v14l-5-4H3z M16 8q4 4 0 8 M19 5q7 7 0 14',
  trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7'
};

export function icon(key) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  const path = document.createElementNS(svg.namespaceURI,'path');
  for(const [attr,val] of Object.entries({d:paths[key],fill:['play','stop'].includes(key)?'currentColor':'none',stroke:'currentColor','stroke-linecap':'round','stroke-linejoin':'round','stroke-width':1.85})) path.setAttribute(attr,val);
  svg.append(path);
  return svg;
}

export function drawStudio(canvas) {
  const ctx = canvas.getContext('2d');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let frame, previous = -100, visible = false;
  function draw(time) {
    if (!visible) return;
    if (!reduce) frame = requestAnimationFrame(draw);
    if (time-previous<70 && !reduce) return;
    previous=time;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    const d=Math.min(2,devicePixelRatio);
    if (canvas.width!==w*d || canvas.height!==h*d) {
      canvas.width=w*d; canvas.height=h*d;
    }
    ctx.setTransform(d,0,0,d,0,0);
    ctx.clearRect(0,0,w,h);
    ctx.translate(w/2,h/2);
    const t=reduce?0:time/3200, r=h*.37;
    for (let i=0; i<3; i++){
      ctx.strokeStyle='rgba(112,96,240,'+(.115-i*.024)+')';
      ctx.lineWidth=.8;
      ctx.beginPath();ctx.arc(0,0,r*(.93+.17*i),0,Math.PI*2);ctx.stroke();
    }
    const width=w*.95;
    const grad=ctx.createLinearGradient(-width/2,0,width/2,0);
    ['#6e80ff00','#5fa7ff','#4245ee','#9138fa','#ea87d1','#f09de000'].forEach((c,i)=>grad.addColorStop([0,.24,.44,.58,.76,1][i],c));
    ctx.strokeStyle=grad;
    const pi=Math.PI;
    for (let k=0;k<88;k++) {
      const z=k/87;
      ctx.lineWidth=.85;
      ctx.globalAlpha=.32+.3*Math.sin(pi*z);
      ctx.beginPath();
      for(let i=-190;i<=190;i++) {
        const x=i/190;
        const envelope=Math.exp(-6.4*x*x);
        const a=2.2*Math.sin(x*3.1+t*.42);
        const y=envelope*(.73*Math.sin(9*x+3.3*z+a+t*.42-1.9)
            +.25*Math.sin(13*x-3*z+t*.45)+.16*Math.cos(5*x+t+z*3))
            +.15*Math.sin(x*16+t+z*5)*(1-envelope);
        ctx.lineTo(x*width/2,r*y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha=1;
  }
  new IntersectionObserver(entries=>{
    visible = entries[0].isIntersecting;
    cancelAnimationFrame(frame);
    if(visible) draw(performance.now());
  }).observe(canvas);
  if (reduce) new ResizeObserver(()=>draw(0)).observe(canvas);
}
