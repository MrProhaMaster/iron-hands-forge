import {resolveAppearance} from './appearance.mjs';

const leather = Object.freeze({color:'#80563D', metallic:0, roughness:.77, opacity:1});
const lightSteel = '#BDC6CF';
const darkSteel = '#485360';

function luminance(hex) {
  const linear = offset => {
    const v = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  };
  return .2126 * linear(1) + .7152 * linear(3) + .0722 * linear(5);
}

function contrast(a, b) {
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

// The studio and the exported GLB resolve paint from the same marine.
export function resolveWeaponAppearance(soldier, role) {
  if (role === 'leather') return leather;
  const armour = resolveAppearance(soldier, '', 'armor');
  if (role === 'armor') return armour;
  if (role === 'matte_armor') return {...armour, metallic:0, roughness:.90};
  if (role !== 'metal') throw Error('Unknown weapon material role: ' + role);
  const metal = resolveAppearance(soldier, '', 'metal');
  const shell = luminance(armour.color);
  if (contrast(shell, luminance(metal.color)) >= 2) return metal;
  const darkContrast = contrast(shell, luminance(darkSteel));
  const lightContrast = contrast(shell, luminance(lightSteel));
  return {...metal, color:darkContrast > lightContrast ? darkSteel : lightSteel};
}
