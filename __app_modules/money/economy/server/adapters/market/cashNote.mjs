import { createCanvas } from 'canvas';
import QRCode from 'qrcode';

// 144 x 72 mm at 203 dpi. Feed the short edge first, without scaling the QR.
export function cashNote({ amount, issuedAt, expiresAt, id, personName, coinName, token, timezone = "UTC", sample = false }, rotate = true) {
  // Replace two 30-dot feeds with precise margins on the roll. The
  // office cutter leaves extra paper on the right of the landscape note.
  const paper = createCanvas(rotate ? 576 : 1152, rotate ? 1212 : 576);
  const c = paper.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, paper.width, paper.height);
  if (rotate) { c.translate(576, 48); c.rotate(Math.PI / 2); }
  const black = '#000', white = '#fff', tau = Math.PI * 2;
  c.antialias = 'none';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  function box(x,y,w,h,fill = black) {
    c.fillStyle = fill;
    c.fillRect(x,y,w,h);
  }
  function text(s,x,y,size,width,font = size >= 40 ? 'serif' : 'sans-serif',color = black) {
    c.fillStyle = color;
    c.font = 'bold ' + size + 'px ' + font;
    c.fillText(s,x,y,width);
  }
  function ink(fill, weight) {
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (weight) { c.lineWidth = weight; c.stroke(); }
  }
  function oval(x,y,a,b,fill = white,weight = 3) {
    c.beginPath();
    c.ellipse(x,y,a,b,0,0,tau);
    ink(fill,weight);
  }
  function path(points,fill,weight = 3) {
    c.beginPath();
    for (const [x,y] of points) c.lineTo(x,y);
    ink(fill,weight);
  }
  function star(x,y,r,color = black) {
    path(Array.from({length:10},(_,i) => {
      const a = i * tau / 10, d = i % 2 ? r * .44 : r;
      return [x + Math.sin(a)*d,y - Math.cos(a)*d];
    }),color,0);
  }
  function rosette(x,y,w,h,n,depth) {
    for (let k = 0; k < 4; k++) {
      path(Array.from({length:721},(_,i) => {
        const a = i*tau/720, r = depth*Math.cos(n*a + k*tau/4);
        return [x+(w+r)*Math.cos(a), y+(h+r)*Math.sin(a)];
      }),null,1.5);
    }
  }
  box(0,0,1152,576,white);
  for (const [d,w] of [[10,7],[22,2],[43,4],[52,2]]) {
    c.lineWidth = w;
    c.strokeRect(d,d,1152-2*d,576-2*d);
  }
  for (const y of [33,543]) for (let x=34;x<1130;x+=14) oval(x,y,4,6,null,2);
  for (const x of [33,1119]) for (let y=68;y<510;y+=14) oval(x,y,6,4,null,2);
  for (const x of [68,1084]) for (const y of [68,508]) {
    oval(x,y,50,50,white,5);
    rosette(x,y,37,37,12,8);
    oval(x,y,26,26,black);
    star(x,y,22,white);
  }
  text('F A M I L Y   B A N K',576,87,47,635);
  for (const x of [236,916]) {
    for (const y of [79,93]) box(x-100,y,200,2);
    oval(x,86,29,21,white,0);
    star(x,86,18);
  }
  // Bank seal.
  rosette(576,288,155,155,24,10);
  oval(576,288,140,140,white,6);
  oval(576,288,131,131,white,3);
  path([[480,244],[576,198],[672,244],[672,257],[480,257]],black,0);
  oval(576,228,13,13,white,0);
  box(490,262,172,7);
  for (const x of [503,544,585,626]) box(x,274,23,72);
  box(498,351,156,7);
  box(493,363,166,12);
  path([[471,383],[576,395],[681,383],[710,433],[576,450],[442,433],[471,383]],black);
  text('PAY TO',576,417,23,160,'sans-serif',white);
  // Recipient cartouche.
  for (const x of [350,802]) star(x,480,18);
  box(388,448,376,63,black);
  box(392,452,368,55,white);
  text(personName.toUpperCase(),576,480,40,350,personName.length > 10 ? 'sans-serif' : 'serif');
  const left=234, right=918;
  text('CASH CERTIFICATE',left,155,26,314);
  text('$'+Number(amount.usd).toFixed(2),left,232,100,314);
  text('U S   D O L L A R S',left,298,23,300,'sans-serif');
  box(86,326,296,3);
  text(amount.coins+' '+coinName.toUpperCase(),left,360,35,296);
  if (amount.usdPerCoin) text('$'+amount.usdPerCoin.toLocaleString('en-US',{minimumFractionDigits:2, maximumFractionDigits:8})+' PER '+coinName.toUpperCase(),left,399,22,306,'sans-serif');
  const date = iso => new Date(iso).toLocaleDateString('en-US',{timeZone:timezone,month:'short',day:'numeric',year:'numeric'}).toUpperCase();
  text('ISSUED',left,458,20,182,'sans-serif');
  text(date(issuedAt),left,492,24,206);
  text('REDEEM BY',right,458,20,182,'sans-serif');
  text(expiresAt ? date(expiresAt) : 'NO EXPIRY',right,492,24,206);
  text(sample ? 'SAMPLE ONLY' : 'SCAN TO REDEEM',right,153,25,310);
  const {modules} = QRCode.create(token,{errorCorrectionLevel:'M'});
  const step = Math.floor(240/(modules.size+8));
  if (step < 3) throw new Error('Certificate token too long');
  const start = Math.floor(modules.size*step/2);
  for (let y=0;y<modules.size;y++) for (let x=0;x<modules.size;x++) {
    if (modules.get(y,x)) box(right-start+x*step,285-start+y*step,step,step);
  }
  text(id,right,414,21,322,'monospace');
  return paper.toBuffer('image/png');
}
