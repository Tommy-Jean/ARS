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
  {
    name: "Animated axial turbine",
    description: "Generic scene commands · custom lofted blades · radial repetition · moving groups and flow",
    source: lesson(
      "TITLE How an axial turbine works",
      "SAY A turbine turns fluid energy into rotation.",
      draw({
        k:"scene3d",area:[30,30,940,490],spin:false,camera:[4.7,3.3,8.8],
        groups:[{id:"stator",p:[-.85,0,0]},{id:"rotor",p:[.7,0,0],motion:{type:"rotate",axis:"x",period:4}}],
        objects:[
          {type:"tube",p:[0,0,0],r:2.13,inner:2.0,h:4.1,arc:225,rot:[0,0,-90],hex:"#748493",finish:"metal"},
          {type:"tube",p:[-1.98,0,0],r:2.28,inner:1.99,h:.19,arc:225,rot:[0,0,-90],hex:"#aebfcb",finish:"metal"},
          {type:"tube",p:[1.98,0,0],r:2.28,inner:1.99,h:.19,arc:225,rot:[0,0,-90],hex:"#aebfcb",finish:"metal"},
          {type:"cylinder",group:"rotor",p:[.4,0,0],r:.28,h:6.6,rot:[0,0,-90],hex:"#c4cbd5",finish:"metal"},
          {type:"tube",group:"stator",p:[0,0,0],r:.58,inner:.34,h:.56,rot:[0,0,-90],hex:"#4fafe1",finish:"metal"},
          {type:"loft",group:"stator",hex:"#63b8ed",finish:"metal",repeat:{axis:"x",count:11},sections:[
            {y:.55,pts:[[-.39,-.16],[-.18,-.18],[.1,-.07],[.36,.23],[.28,.32],[.06,.18],[-.18,.03],[-.36,-.08]]},
            {y:1.28,pts:[[-.38,-.22],[-.16,-.24],[.12,-.1],[.36,.22],[.28,.3],[.03,.15],[-.2,-.03],[-.36,-.14]]},
            {y:1.99,pts:[[-.32,-.19],[-.1,-.22],[.12,-.08],[.33,.2],[.25,.27],[.04,.12],[-.16,-.01],[-.3,-.1]]}
          ]},
          {type:"cylinder",group:"rotor",r:.61,h:.59,rot:[0,0,-90],hex:"#b3a184",finish:"metal"},
          {type:"loft",group:"rotor",hex:"#e9b85f",finish:"metal",repeat:{axis:"x",count:12},sections:[
            {y:.58,pts:[[-.37,.19],[-.18,.25],[.08,.15],[.35,-.19],[.29,-.27],[.04,-.1],[-.2,.06],[-.35,.11]]},
            {y:1.25,pts:[[-.32,.24],[-.13,.27],[.13,.14],[.35,-.2],[.28,-.26],[.04,-.06],[-.16,.1],[-.31,.16]]},
            {y:1.93,pts:[[-.25,.29],[-.12,.3],[.12,.15],[.28,-.12],[.23,-.2],[.03,-.04],[-.12,.14],[-.24,.23]]}
          ]},
          {type:"flow",pts:[[-4,1.25,.5],[-2,1.25,.5],[-.9,1.15,.7],[.1,1.05,.95],[1.3,1.18,.6],[3.9,1.25,.5]],hex:"#78d9ff",r:.07,count:16,period:3.6},
          {type:"flow",pts:[[-4,-.9,.95],[-2,-.9,.95],[-.9,-.7,1.15],[.1,-.4,1.25],[1.3,-.85,1],[3.9,-.9,.95]],hex:"#78d9ff",r:.055,count:14,period:3.6},
          {type:"label",p:[-3.15,2.13,.2],t:"INLET",c:"blue"},
          {type:"label",p:[-.85,2.55,.1],t:"FIXED VANES",c:"blue"},
          {type:"label",p:[1,2.35,.2],t:"ROTOR BLADES",c:"amber"},
          {type:"label",p:[3.1,-.5,.45],t:"SHAFT",c:"white"},
          {type:"label",p:[3.15,1.8,.2],t:"OUTLET",c:"white"}
        ]
      }),
      "SAY The blue stationary vanes direct the flow onto the golden moving blades, which drive the shaft.",
      draw({k:"text",p:[45,550],t:"Blue: fixed vanes and illustrative flow  ·  Gold: rotating blades",s:22,c:"white"}),
      "SAY Change the animation speed or pause it to inspect the simplified mechanism.",
      draw({k:"text",p:[45,579],t:"One turbine stage · schematic motion, not a fluid simulation",s:18,c:"dim"})
    )
  },
];
