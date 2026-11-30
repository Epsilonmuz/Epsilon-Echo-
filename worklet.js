// Echo Lab — AudioWorklet: plays the periodic ultrasonic chirp and streams raw mic samples back.
class EchoSonarProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chirp = null; this.pos = 0; this.gain = 1; this.on = true;
    this.buf = new Float32Array(1024); this.fill = 0;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.chirp) { this.chirp = m.chirp; this.pos = 0; }
      if (m.gain !== undefined) this.gain = m.gain;
      if (m.on !== undefined) this.on = m.on;
    };
  }
  process(inputs, outputs) {
    const out = outputs[0];
    const n = out[0].length;
    if (this.chirp) {
      const c = this.chirp, g = this.on ? this.gain : 0;
      for (let i = 0; i < n; i++) {
        const v = g * c[this.pos];
        for (let ch = 0; ch < out.length; ch++) out[ch][i] = v;
        if (++this.pos === c.length) this.pos = 0;
      }
    }
    const inp = inputs[0] && inputs[0][0];
    if (inp) {
      for (let i = 0; i < inp.length; i++) {
        this.buf[this.fill++] = inp[i];
        if (this.fill === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.fill = 0; }
      }
    }
    return true;
  }
}
registerProcessor('echo-sonar', EchoSonarProcessor);
