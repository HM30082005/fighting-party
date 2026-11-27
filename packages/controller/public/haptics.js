// Vibration with fallbacks.
// Android: the Vibration API. iPhone: Safari has no Vibration API, but since iOS 18 toggling a
// "switch" checkbox gives a light tap, so we toggle a hidden one. The controller shows a short edge pulse.

let iosSwitch = null;

function iosTap() {
  if (!iosSwitch) {
    const label = document.createElement('label');
    label.style.cssText = 'position:fixed;left:-100px;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
    label.setAttribute('aria-hidden', 'true');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    input.tabIndex = -1;
    label.appendChild(input);
    document.body.appendChild(label);
    iosSwitch = label;
  }
  iosSwitch.click();
}

const canVibrate = typeof navigator.vibrate === 'function';

/** Short buzz, e.g. pressing a gamepad button. */
export function tick() {
  if (canVibrate) navigator.vibrate(8);
}

/** You got hit: stronger the more damage, weaker when blocked. */
export function hit(damage, blocked) {
  if (canVibrate) navigator.vibrate(blocked ? 25 : Math.min(40 + damage * 8, 160));
  else iosTap();
  const flash = document.getElementById('flash');
  flash.dataset.impact = blocked ? 'block' : damage >= 8 ? 'heavy' : 'hit';
  flash.classList.remove('on');
  void flash.offsetWidth; // restart the edge pulse
  flash.classList.add('on');
}
