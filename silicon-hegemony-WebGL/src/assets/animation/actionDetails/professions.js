import { ANIM_ACTION_MODES as M } from '../../rig/rigConstants.js';
import { score } from './scores.js';
import { FOOT } from './foot.js';
function outfit(name, a, b) {
    // Occupational inspections only use freed hands. Actual work or treatment
    // keeps full priority in the renderer, so a visual gesture never fakes delivery.
    return Object.freeze([...FOOT,score(name,a[0],'still',a[1],a.slice(2)),score(name,b[0],'travel',b[1],b.slice(2))]);
}
export const WORKER=outfit('worker',
 ['sight-along-a-line',M.CREW_OBSERVE,[.16,.32,-.37,-.42,.56,.31],[.44,.49,-.52,.29,.41,.68],[.69,.31,-.34,.78,.23,.63]],
 ['check-tool-at-hip',M.STOW_GEAR,[.17,.12,.31,.16,.37,.27],[.38,.38,.49,.51,.72,.79],[.58,-.17,.11,.34,.32,.55],[.79,.04,-.12,-.12,.03,.2]]);
export const CARE=outfit('care',
 ['count-a-quiet-beat',M.SELF_AID,[.17,.22,-.14,-.26,.54,.56],[.39,.31,-.16,-.34,.64,.72],[.53,.19,-.08,-.23,.4,.46],[.70,.28,-.11,-.29,.55,.67]],
 ['secure-a-care-bag',M.STOW_GEAR,[.17,.15,-.36,-.47,.32,.42],[.44,.28,-.48,-.61,.48,.83],[.63,-.18,.22,.12,-.12,.61],[.81,.05,.1,.19,.03,.23]]);
export const REPAIR=outfit('repair',
 ['inspect-a-fastener',M.CREW_OBSERVE,[.19,.4,.32,.26,.71,.3],[.42,.54,.44,-.16,.8,.72],[.63,.36,.54,.38,.56,.65]],
 ['secure-tool-roll',M.STOW_GEAR,[.18,.29,.24,.16,.46,.5],[.35,.4,-.3,-.24,.57,.78],[.60,-.14,-.21,-.09,.12,.51],[.79,.1,.07,.1,.16,.22]]);
export const LEADER=outfit('leader',
 ['count-the-column',M.SEARCH,[.17,.07,-.29,-.64,-.11,.47],[.41,.22,.19,.08,.15,.81],[.63,.14,.42,.77,.05,.60],[.79,.04,.18,.35,.12,.26]],
 ['give-a-pace-cue',M.SOCIETY_TALK,[.15,.1,-.24,-.42,.16,.39],[.36,-.18,-.38,-.63,-.27,.81],[.48,.23,-.27,-.56,.33,.49],[.69,.11,-.16,-.25,.14,.67]]);

