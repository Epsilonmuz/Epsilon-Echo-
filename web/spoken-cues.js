// Directions are relative to the operator's starting aim on the range map.
function direction(angle) {
  const sectors = ['ahead', 'ahead right', 'right', 'behind right', 'behind', 'behind left', 'left', 'ahead left'];
  return sectors[((Math.round(angle / 45) % 8) + 8) % 8];
}

function distance(meters) {
  const tenths = Math.round(meters * 10);
  return tenths < 10 ? tenths * 10 + ' centimeters' :
    (tenths / 10).toString() + (tenths === 10 ? ' meter' : ' meters');
}

export function description(range, livingRange, angle, live) {
  if (!Number.isFinite(range) || range <= 0) return 'Reading unavailable.';
  const aim = direction(angle);
  const first = live ? 'Aiming ' + aim + '. Echo' : 'Echo ' + aim;
  const parts = [first + ', about ' + distance(range) + '.'];
  if (Number.isFinite(livingRange) && livingRange > 0) {
    parts.push('Possible living being, about ' + distance(livingRange) + '.');
  }
  return parts.join(' ');
}

export function cueController(say, cancel) {
  let enabled = false, candidate = '', since = 0, previous = '', last = -Infinity;
  function reset() {
    if (enabled) cancel();
    candidate = previous = '';
    last = -Infinity;
  }
  return {
    enable(value) {
      reset();
      enabled = value;
      if (enabled) say('Spoken cues on.');
    },
    reset,
    update(message, now) {
      if (!enabled) return;
      if (candidate !== message) {
        candidate = message;
        since = now;
      }
      const unavailable = message === 'Reading unavailable.';
      if (now - since < (unavailable ? 1200 : 450) || previous === message) return;
      if (!unavailable && now - last < 3500) return;
      cancel();
      say(message);
      previous = message;
      last = now;
    }
  };
}
