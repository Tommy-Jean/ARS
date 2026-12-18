interface Sample { name: string; description: string; source: string }
const draw = (obj: object) => `DRAW ${JSON.stringify(obj)}`;
const lesson = (...lines: string[]) => lines.join("\n");
export const samples: Sample[] = [
  {
    name: "Website request", description: "Process diagram · icons · two explanation boxes",
    source: lesson(
      "TITLE How a website loads",
      "SAY Your browser first asks DNS for the website's address.",
      draw({k:"graph",area:[45,55,910,240],dir:"LR",nodes:[{id:"browser",t:"Browser",icon:"monitor",c:"orange"},{id:"dns",t:"DNS resolver",icon:"globe",c:"blue"},{id:"server",t:"Web server",icon:"server",c:"green"}],edges:[["browser","dns","hostname"],["dns","browser","IP address"],["browser","server","HTTPS"]]}),
      "SAY With the address, the browser opens a secure connection.",
      draw({k:"icon",n:"lock",p:[500,360],s:68,c:"green",t:"Encrypted connection"}),
      draw({k:"line",p:[80,310,920,310],c:"dim",dash:true}),
      "ZOOM Inside a DNS lookup",
      "SAY The resolver follows a hierarchy until it finds the authoritative record.",
      draw({k:"graph",area:[50,45,900,490],dir:"TB",nodes:[{id:"r",t:"Recursive resolver",icon:"search",c:"blue"},{id:"root",t:"Root nameserver",icon:"globe"},{id:"tld",t:".com nameserver",icon:"network"},{id:"auth",t:"Authoritative server",icon:"shield",c:"green"}],edges:[["r","root","1"],["root","tld","2"],["tld","auth","3"]]}),
      "BACK",
      "SAY The server returns the page, and your browser renders it.",
      draw({k:"box",p:[135,475,730,65],t:"DNS locates the server. HTTPS transfers the page.",c:"orange",fill:true,s:24})
    )
  },
  {
    name: "Water molecule", description: "Interactive 3D · labelled geometry · annotations",
    source: lesson(
      "TITLE The shape of water",
      "SAY Water has one oxygen atom and two hydrogen atoms.",
      draw({k:"scene3d",area:[30,30,610,500],spin:true,objects:[{type:"sphere",p:[0,0,0],r:0.85,c:"red"},{type:"bond",from:[0,0,0],to:[1.58,1.22,0],r:0.13,c:"dim"},{type:"sphere",p:[1.58,1.22,0],r:0.48,c:"white"},{type:"bond",from:[0,0,0],to:[-1.58,1.22,0],r:0.13,c:"dim"},{type:"sphere",p:[-1.58,1.22,0],r:0.48,c:"white"},{type:"label",p:[0,-1.05,0],t:"Oxygen",c:"red"},{type:"label",p:[1.58,1.94,0],t:"H",c:"white"},{type:"label",p:[-1.58,1.94,0],t:"H",c:"white"}]}),
      "SAY The bonds form an angle of about one hundred and four point five degrees.",
      draw({k:"math",tex:"\\angle HOH \\approx 104.5^\\circ",p:[640,185],s:27,c:"amber"}),
      draw({k:"text",p:[640,310],t:"Bent geometry",s:25,c:"white"}),
      draw({k:"text",p:[640,355],t:"Drag to rotate",s:19,c:"dim"}),
      draw({k:"text",p:[640,389],t:"Scroll to zoom",s:19,c:"dim"})
    )
  },
  {
    name: "Sine and cosine", description: "MathJax · function plot · shared axes",
    source: lesson(
      "TITLE Sine and cosine",
      "SAY Both functions describe repeating waves.",
      draw({k:"math",tex:"y=\\sin x,\\quad y=\\cos x",p:[63,40],s:34,c:"white"}),
      draw({k:"plot",area:[105,141,790,310],x:[-6.283,6.283],y:[-1.4,1.4],fns:[{f:"sin(x)",t:"sin x",c:"blue"},{f:"cos(x)",t:"cos x",c:"orange"}],xl:"",yl:"value"}),
      "SAY Cosine is the same wave shifted by a quarter of a cycle.",
      draw({k:"text",p:[770,477],t:"x (radians)",s:18,c:"dim"}),
      draw({k:"math",tex:"\\cos x=\\sin\\left(x+\\frac{\\pi}{2}\\right)",p:[110,500],s:31,c:"amber"})
    )
  },
  {
    name: "Chocolate chip cookie", description: "Original SVG illustration · gradients · pen outlines",
    source: lesson(
      "TITLE A chocolate chip cookie",
      "SAY Let's draw a golden cookie, complete with chocolate chips.",
      draw({k:"svg",area:[145,22,710,510],svg:`<svg viewBox="0 0 420 330"><defs><radialGradient id="dough" cx="38%" cy="27%" r="75%"><stop offset="0" stop-color="#ffe4a3"/><stop offset=".58" stop-color="#eab16a"/><stop offset="1" stop-color="#995023"/></radialGradient><radialGradient id="chip"><stop stop-color="#905238"/><stop offset="1" stop-color="#3b1d12"/></radialGradient></defs><ellipse cx="210" cy="283" rx="156" ry="32" fill="#30170c" opacity=".6"/><path d="M57 154 Q58 76 113 51 Q181 15 247 34 Q324 38 354 108 Q386 163 343 222 Q309 285 234 290 Q156 302 99 250 Q47 222 57 154Z" fill="#a35e2d" stroke="#6c381a" stroke-width="4"/><path d="M57 145 Q61 69 119 43 Q173 11 247 25 Q320 32 353 98 Q383 153 338 210 Q309 266 232 278 Q158 288 97 239 Q45 207 57 145Z" fill="url(#dough)" stroke="#b37539" stroke-width="3"/>${[[115,91,15],[185,64,18],[259,80,17],[307,126,15],[88,165,12],[155,143,23],[231,122,18],[270,195,22],[181,220,19],[117,223,12],[312,217,11],[216,175,9],[245,250,12]].map(([x,y,r],i)=>`<path d="M${x-r} ${y-2} Q${x-r*.8} ${y-r} ${x+2} ${y-r*.8} L${x+r} ${y-r*.25} Q${x+r*.7} ${y+r} ${x-4} ${y+r*.75}Z" fill="url(#chip)" stroke="#4e2515" stroke-width="1.5" transform="rotate(${i*19} ${x} ${y})"/><ellipse cx="${x-3}" cy="${y-5}" rx="${r*.34}" ry="${r*.17}" fill="#c88b62" opacity=".45"/>`).join("")}${Array.from({length:24},(_,i)=>{const a=i*2.4,r=34+((i*37)%99);return `<circle cx="${(210+Math.cos(a)*r).toFixed(1)}" cy="${(150+Math.sin(a)*r*.78).toFixed(1)}" r="${2+i%3}" fill="#9e5d36" opacity=".3"/>`}).join("")}</svg>`}),
      "SAY The toasted edge is darker, and the center stays a little soft.",
      draw({k:"arrow",p:[845,395,740,385],c:"amber"}),
      draw({k:"text",p:[750,432],t:"Toasted edge",s:19,c:"amber"}),
      draw({k:"text",p:[65,550],t:"Golden dough · melted chocolate · crisp edges",s:23,c:"white"})
    )
  },
  {
    name: "Plant growth", description: "Bar chart · units · comparison",
    source: lesson(
      "TITLE Comparing plant growth",
      "SAY This example compares four plants after the same number of days.",
      draw({k:"bars",area:[100,55,800,410],data:[["Plant A",6],["Plant B",10],["Plant C",15],["Plant D",12]],unit:"cm",c:"green"}),
      "SAY Plant C is tallest, at fifteen centimeters.",
      draw({k:"box",p:[185,495,630,62],t:"Plant C grew 2.5 times as tall as Plant A.",c:"amber",s:24,fill:true})
    )
  },
  {
    name: "Pen primitives", description: "Lines · arrows · circles · path · text · clear page",
    source: lesson(
      "TITLE Sketching with pen primitives",
      "SAY ARS can draw simple shapes and annotate them.",
      draw({k:"circle",p:[175,178,75],c:"orange",fill:true}),
      draw({k:"rect",p:[330,103,160,150],c:"blue",fill:true}),
      draw({k:"box",p:[630,112,285,130],t:"Rounded box",c:"green",fill:true}),
      "SAY It also supports arrows, curves and freehand paths.",
      draw({k:"arrow",p:[175,280,175,440],c:"amber"}),
      draw({k:"curve",p:[330,440,410,265,490,440],head:true,c:"blue"}),
      draw({k:"line",p:[630,315,915,315],dash:true,c:"green"}),
      draw({k:"path",d:[[630,440],[665,380],[700,440],[735,380],[770,440],[805,380],[840,440],[875,380],[915,440]],c:"orange"}),
      draw({k:"text",p:[75,555],t:"Every mark uses the actual ARS drawing renderer.",s:24,c:"white"})
    )
  },
  {
    name: "Four-stroke engine", description: "Interactive 3D cutaway · moving piston and valves · crank-angle control",
    source: lesson(
      "TITLE How a four-stroke engine works",
      "SAY First, the intake valve opens as the piston moves down, drawing in the air-fuel mixture.",
      draw({k:"sim",preset:"engine",area:[25,25,950,550],phase:"intake"}),
      "SAY Both valves shut, and the piston rises to compress the mixture.",
      draw({k:"sim",preset:"engine",area:[25,25,950,550],phase:"compression"}),
      "SAY A spark ignites the mixture, and expanding gas pushes the piston down, turning the crankshaft.",
      draw({k:"sim",preset:"engine",area:[25,25,950,550],phase:"power"}),
      "SAY The exhaust valve opens, and the rising piston pushes the spent gas out.",
      draw({k:"sim",preset:"engine",area:[25,25,950,550],phase:"exhaust"}),
      "SAY The full cycle takes two crankshaft revolutions. Rotate the model or scrub through the strokes.",
      draw({k:"sim",preset:"engine",area:[25,25,950,550],phase:"cycle"})
    )
  },
  {
    name: "Pendulum experiment", description: "Interactive 3D physics · adjustable length and gravity · measured period formula",
    source: lesson(
      "TITLE What controls a pendulum's period?",
      "SAY Try changing the length or gravity. A longer pendulum takes more time to swing.",
      draw({k:"sim",preset:"pendulum",area:[25,25,950,550],length:1.5,gravity:9.8})
    )
  },
];
