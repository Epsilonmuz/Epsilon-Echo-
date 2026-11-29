import { cueController, description } from './spoken-cues.js';
// A range alone constrains an echo to a ring. Bearing is supplied by the operator.
const NS = 'http://www.w3.org/2000/svg';
const scale = 42, cx = 160, cy = 145;
function shape(tag, attrs, parent, text = '') {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.textContent = text;
  parent.append(node);
  return node;
}

export function roomMap(host, live) {
  host.innerHTML = `<h2>${live ? 'Live range map' : 'Virtual room map'}</h2>
    <svg viewBox="0 0 320 290" class="room-plan" role="img" aria-label="Top-down map centered on the phone"></svg>
    <p class="map-key"><span>○ Echo range</span> · ${live ? 'Amber dots: manually aimed readings' : 'Amber: simulated target and back wall'} · Gray: your sketch</p>
    <p class="note">${live ? 'Keep the phone in one place. Set its aim before marking a reading. Blank areas are unknown.' : 'Draw with a finger or mouse to annotate the floor plan. Sketches do not change the simulation.'}</p>
    ${live ? '<label>Phone aim relative to starting direction <output>0°</output><input type="range" min="-180" max="180" value="0" step="5"></label><button type="button" class="btn secondary mark" disabled>Mark current reading</button>' : ''}
    <label class="check"><input type="checkbox" class="voice"> Spoken cues</label>
    <button type="button" class="btn secondary undo" disabled>Undo last mark</button>
    <p class="note summary" role="status"></p>`;
  const svg = host.querySelector('svg'), summary = host.querySelector('.summary');
  for (let i = -3; i <= 3; i++) {
    const x = cx + i*scale, y = cy + i*scale;
    shape('path', {d:`M ${x} 0 V 290 M 0 ${y} H 320`, stroke:'#21303c', 'stroke-width':0.65}, svg);
  }
  for (let i = 1; i <= 3; i++) {
    shape('circle', {cx,cy,r:i*scale, fill:'none',stroke:'#33424f','stroke-dasharray':'2 5'},svg);
    shape('text',{x:cx+i*scale-5,y:cy+14,fill:'#9baab7','font-size':9},svg,i+'m');
  }
  const room = shape('g',{stroke:'#ffb547',fill:'#ffb547'},svg);
  const ring = shape('circle',{cx,cy,r:0,stroke:'#5ad8ff','stroke-width':2,fill:'none',visibility:'hidden'},svg);
  const ink = shape('g',{},svg);
  shape('path',{d:'M160 138 l5 12 -5 -2 -5 2 Z',fill:'#eef5fb'},svg);
  shape('text',{x:cx+8,y:cy-6,fill:'#eef5fb','font-size':9},svg,'Phone');
  const undo = host.querySelector('.undo'), mark = host.querySelector('.mark');
  const heading = host.querySelector('input[type=range]');
  const voice = host.querySelector('.voice');
  const synth = window.speechSynthesis;
  const speaker = cueController(message => {
    const utterance = new SpeechSynthesisUtterance(message);
    utterance.lang = 'en-US';
    synth.speak(utterance);
  }, () => synth.cancel());
  voice.disabled = !synth || typeof SpeechSynthesisUtterance === 'undefined';
  if (voice.disabled) voice.parentElement.append(' (unavailable in this browser)');
  voice.onchange = () => speaker.enable(voice.checked);
  function stopVoice() {
    speaker.enable(false);
    voice.checked = false;
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopVoice(); });
  let stroke, activePointer, latest = null, updated = 0;
  function count() {
    undo.disabled = !ink.childElementCount;
    summary.textContent = ink.childElementCount + ' saved marks.';
  }
  undo.onclick = () => { ink.lastElementChild?.remove(); count(); };
  function coord(e) {
    return new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
  }
  svg.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    const p = coord(e);
    svg.setPointerCapture(e.pointerId);
    activePointer = e.pointerId;
    stroke = shape('polyline',{points:`${p.x},${p.y} ${p.x+.1},${p.y}`,stroke:'#a9b3be','stroke-width':2.5,'stroke-linecap':'round','stroke-linejoin':'round',fill:'none'},ink);
  };
  svg.onpointermove = e => {
    if (!stroke || activePointer !== e.pointerId) return;
    const p = coord(e), point = svg.createSVGPoint();
    point.x = p.x; point.y = p.y; stroke.points.appendItem(point);
  };
  svg.onlostpointercapture = () => { stroke = null; activePointer = undefined; count(); };
  if (live) {
    heading.oninput = () => { host.querySelector('output').value = heading.value+'°'; };
    mark.onclick = () => {
      if (latest === null || performance.now()-updated > 600) return;
      const angle = Number(heading.value)*Math.PI/180;
      shape('circle',{cx:cx+scale*latest*Math.sin(angle),cy:cy-scale*latest*Math.cos(angle),r:3.5,fill:'#ffb547'},ink);
      count();
      summary.textContent += ' Last reading '+latest.toFixed(2)+' meters at '+heading.value+' degrees.';
    };
  }
  return {
    stopVoice,
    resetVoice: speaker.reset,
    range(value, livingRange = null) {
      latest = Number.isFinite(value) && value>0 && value<=3 ? value : null;
      updated = performance.now();
      ring.setAttribute('visibility',latest===null?'hidden':'visible');
      if (latest!==null) ring.setAttribute('r',latest*scale);
      speaker.update(description(latest, livingRange, live ? Number(heading.value) : 0, live), updated);
      if (mark) mark.disabled = latest===null;
    },
    scene(kind, target, wall) {
      room.replaceChildren();
      if (wall>0) shape('line',{x1:cx-65,x2:cx+65,y1:cy-wall*scale,y2:cy-wall*scale,'stroke-width':3},room);
      if (kind!==0) shape('circle',{cx,cy:cy-target*scale,r:5},room);
    }
  };
}
