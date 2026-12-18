import { ANIM_ACTION_MODES as M } from '../../rig/rigConstants.js';
import { score } from './scores.js';
// Compound terrain transitions require simultaneous measured grade and
// movement/turn/bank. Do not synthesize these from an animation-clock counter.
export function gradeTransfers(family) {
    const f = family==='foot', z=family==='undead';
    if(f)return [
      score('foot','brace-to-stop-on-grade','still',M.REST,[[.15,.43,-.12,.15,.51,.31],[.35,.51,.27,.32,.64,.66],[.62,-.11,.14,.06,.14,.42],[.82,.04,-.08,-.08,.07,.15]]),
      score('foot','push-away-uphill','travel',M.NONE,[[.16,.39,-.33,.15,.29,0],[.37,.58,.07,.23,.21,0],[.57,-.12,.24,-.12,-.27,0],[.82,.19,-.02,-.03,.21,0]]),
      score('foot','sight-the-uphill-turn','travel',M.CREW_OBSERVE,[[.17,.18,-.32,-.53,-.23,.27],[.42,.44,-.46,-.68,-.32,.61],[.64,.28,.04,-.31,.29,.54],[.82,.09,.17,.16,.15,.17]]),
      score('foot','find-the-lower-foothold','travel',M.NONE,[[.17,-.06,.38,.31,.55,0],[.37,.36,.53,.57,.79,0],[.62,.43,-.21,-.13,.49,0],[.82,-.05,-.15,.24,.21,0]]),
      score('foot','steady-on-the-cross-slope','travel',M.REST,[[.16,.31,-.41,-.38,.24,.28],[.42,-.12,-.58,-.19,-.08,.75],[.63,.18,.34,.27,.27,.59],[.82,.09,.16,.03,.11,.19]])];
    if(z)return [
      score('undead','hill-stop-stagger','still',0,[[.15,.61,.39,.44,.67,0],[.32,-.2,-.46,-.29,-.19,0],[.55,.31,.28,.22,.3,0],[.76,.13,-.11,-.12,.14,0]]),
      score('undead','claw-back-upright','travel',0,[[.18,.58,-.37,-.31,.76,0],[.4,.34,-.47,-.68,.55,0],[.59,-.31,.16,.05,-.34,0],[.78,.13,.23,.14,.18,0]]),
      score('undead','lean-into-uphill-turn','travel',0,[[.18,.28,.56,-.38,.43,0],[.43,.53,.68,.47,.61,0],[.7,.25,.19,.57,.42,0]]),
      score('undead','catch-a-downward-slide','travel',0,[[.12,-.21,-.36,-.45,-.34,0],[.32,.54,-.58,-.26,.67,0],[.51,-.14,.41,.37,-.19,0],[.73,.27,.18,.14,.33,0]]),
      score('undead','lurch-with-the-camber','travel',0,[[.17,.37,-.51,-.59,.28,0],[.38,.2,-.64,-.39,.55,0],[.59,-.11,.55,.46,-.28,0],[.81,.22,.17,.13,.37,0]])];
    return [
      score('carriage','weight-on-the-hill-brake','still',0,[[.16,.57,.16,0,0,0],[.36,.42,-.21,0,0,0],[.58,-.27,.08,0,0,0],[.82,.13,.09,0,0,0]]),
      score('carriage','take-the-grade-from-rest','travel',0,[[.19,-.54,.13,0,0,0],[.38,-.45,-.24,0,0,0],[.62,.23,-.11,0,0,0],[.81,-.07,.13,0,0,0]]),
      score('carriage','uphill-corner-load','travel',0,[[.18,-.25,.48,0,0,0],[.39,-.57,.58,0,0,0],[.61,-.24,.35,0,0,0],[.81,.14,-.13,0,0,0]]),
      score('carriage','downhill-corner-check','travel',0,[[.13,.41,-.27,0,0,0],[.34,.59,-.61,0,0,0],[.57,-.19,-.22,0,0,0],[.79,.2,.16,0,0,0]]),
      score('carriage','axles-take-crossgrade','travel',0,[[.12,-.36,.49,0,0,0],[.27,.11,.54,0,0,0],[.49,.44,-.37,0,0,0],[.62,-.16,-.11,0,0,0],[.8,.08,.09,0,0,0]])];
}

